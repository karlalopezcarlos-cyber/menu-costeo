import { NextResponse } from "next/server";
import { requireOrgSession } from "@/lib/tenant";
import { prisma } from "@/lib/prisma";
import { buildRecipesTemplateWorkbook } from "@/lib/excel/export-recipes-template";

export async function GET() {
  const user = await requireOrgSession();

  const categories = await prisma.recipeCategory.findMany({
    where: { organizationId: user.organizationId },
    orderBy: { name: "asc" },
    select: { name: true },
  });

  const buffer = await buildRecipesTemplateWorkbook(categories.map((c) => c.name));

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="plantilla-recetas.xlsx"`,
    },
  });
}
