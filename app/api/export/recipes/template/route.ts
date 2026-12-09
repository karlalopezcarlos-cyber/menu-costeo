import { NextResponse } from "next/server";
import { requireOrgSession } from "@/lib/tenant";
import { prisma } from "@/lib/prisma";
import { buildRecipesTemplateWorkbook } from "@/lib/excel/export-recipes-template";

export async function GET() {
  const user = await requireOrgSession();

  const [categories, productos, subrecetas] = await Promise.all([
    prisma.recipeCategory.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: "asc" },
      select: { name: true },
    }),
    prisma.product.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: "asc" },
      select: { name: true },
    }),
    // Solo las subrecetas: un platillo vendible no se usa como ingrediente de otro, y meter
    // el menu entero en el desplegable lo volveria imposible de recorrer.
    prisma.recipe.findMany({
      where: { organizationId: user.organizationId, archivedAt: null, isMenuItem: false },
      orderBy: { name: "asc" },
      select: { name: true },
    }),
  ]);

  const buffer = await buildRecipesTemplateWorkbook(
    categories.map((c) => c.name),
    productos.map((p) => p.name),
    subrecetas.map((r) => r.name),
  );

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="plantilla-recetas.xlsx"`,
    },
  });
}
