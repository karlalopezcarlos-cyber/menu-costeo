import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { requireSucursalContext } from "@/lib/tenant";
import { prisma } from "@/lib/prisma";
import { instruccionesDelAsistente } from "@/lib/asistente/guia";
import {
  ejecutarHerramienta,
  HERRAMIENTAS,
  type EventoAsistente,
} from "@/lib/asistente/herramientas";

type MensajeChat = { role: "user" | "assistant"; content: string };

const MAX_MENSAJES = 24;
const MAX_LARGO = 2000;

/**
 * Cuantas veces puede pedir herramientas antes de tener que contestar.
 *
 * Una respuesta normal usa una o dos (buscar el producto, abrir la pantalla). El tope esta
 * para que un modelo que se atore buscando no deje una peticion corriendo sin fin, cobrando
 * tokens y con la persona viendo una pantalla quieta.
 */
const MAX_VUELTAS = 5;

/**
 * El modelo.
 *
 * Sonnet y no Opus a proposito: esto lo va a usar la gente que captura, varias veces al dia,
 * y el trabajo es explicar sobre una guia que ya trae escrita y hacer consultas puntuales,
 * no razonar sobre numeros. Opus cuesta varias veces mas por lo mismo. Si algun dia las
 * respuestas se quedan cortas, se cambia esta linea.
 */
const MODELO = "claude-sonnet-5-5";

export async function POST(request: NextRequest) {
  const user = await requireSucursalContext();

  const body = await request.json().catch(() => null);
  const mensajes = body?.messages;

  if (!Array.isArray(mensajes)) {
    return NextResponse.json({ error: "Solicitud invalida." }, { status: 400 });
  }

  const limpios: MensajeChat[] = mensajes
    .filter(
      (m): m is MensajeChat =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim().length > 0,
    )
    .slice(-MAX_MENSAJES)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_LARGO) }));

  if (limpios.length === 0 || limpios[limpios.length - 1].role !== "user") {
    return NextResponse.json({ error: "Falta el mensaje del usuario." }, { status: 400 });
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: "La IA no esta configurada todavia (falta ANTHROPIC_API_KEY)." },
      { status: 503 },
    );
  }

  // El negocio y la sucursal salen de la sesion, nunca de lo que mande el navegador: es lo
  // que garantiza que el asistente no pueda asomarse a los datos de otra sucursal.
  const [negocio, sucursal] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: user.organizationId },
      select: { name: true },
    }),
    prisma.sucursal.findUnique({ where: { id: user.sucursalId }, select: { name: true } }),
  ]);

  const sistema = instruccionesDelAsistente({
    negocio: negocio?.name ?? "este negocio",
    sucursal: sucursal?.name ?? "esta sucursal",
    rol: user.role,
    hoy: new Date().toLocaleDateString("es-MX", { dateStyle: "long" }),
  });

  const cliente = new Anthropic();
  const ctx = { organizationId: user.organizationId, sucursalId: user.sucursalId };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      // Un evento por linea: el texto llega en pedazos y los botones y avisos tienen que poder
      // intercalarse entre ellos sin que el navegador tenga que adivinar donde termina uno.
      function emitir(evento: EventoAsistente) {
        controller.enqueue(encoder.encode(JSON.stringify(evento) + "\n"));
      }

      const conversacion: Anthropic.MessageParam[] = limpios.map((m) => ({
        role: m.role,
        content: m.content,
      }));

      try {
        for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
          const respuesta = cliente.messages.stream({
            model: MODELO,
            max_tokens: 2048,
            // Las instrucciones son casi 3000 tokens que no cambian entre un mensaje y el
            // siguiente de la misma persona. Sin cache se pagarian enteras cada vez, y en
            // una conversacion de ocho idas y vueltas eso es ocho veces la misma guia.
            system: [{ type: "text", text: sistema, cache_control: { type: "ephemeral" } }],
            tools: HERRAMIENTAS,
            messages: conversacion,
          });

          respuesta.on("text", (texto) => emitir({ t: "texto", v: texto }));
          const final = await respuesta.finalMessage();

          const usos = final.content.filter(
            (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
          );
          if (usos.length === 0) break;

          conversacion.push({ role: "assistant", content: final.content });

          const resultados: Anthropic.ToolResultBlockParam[] = [];
          for (const uso of usos) {
            emitir({ t: "consultando", que: uso.name });
            let salida: string;
            let evento: EventoAsistente | undefined;
            try {
              const r = await ejecutarHerramienta(uso.name, uso.input, ctx);
              salida = r.salida;
              evento = r.evento;
            } catch (error) {
              console.error("asistente herramienta " + uso.name + ":", error);
              salida = "No se pudo consultar eso ahorita. Dile a la persona que lo revise en la pantalla.";
            }
            if (evento) emitir(evento);
            resultados.push({ type: "tool_result", tool_use_id: uso.id, content: salida });
          }

          conversacion.push({ role: "user", content: resultados });
        }
      } catch (error) {
        console.error("asistente error:", error);
        emitir({
          t: "texto",
          v: "\n\n[No pude responder en este momento. Intentalo de nuevo en unos segundos.]",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new NextResponse(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
