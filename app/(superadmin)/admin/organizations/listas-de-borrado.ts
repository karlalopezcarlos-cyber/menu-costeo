/**
 * Las listas que usa el borrado de un cliente, en su propio archivo por dos razones: un modulo
 * "use server" solo puede exportar funciones async, y asi la prueba puede leerlas y compararlas
 * contra la base sin arrastrar las acciones del panel.
 */

/**
 * Hijas que no tienen organizationId y hay que vaciar antes que a sus padres.
 *
 * Cuelgan de una fila que si lo tiene (sus renglones, sus salidas), asi que se alcanzan por ahi.
 * Van primero por dos razones distintas: unas apuntan a productos o recetas con RESTRICT y
 * bloquearian el borrado; otras lo hacen con SET NULL, y vaciarles la referencia rompe el CHECK
 * que exige que cada renglon apunte exactamente a una cosa.
 */
export const HIJAS_SIN_NEGOCIO: Array<{ tabla: string; columna: string; padre: string }> = [
  { tabla: "costeador_items", columna: "costeadorId", padre: "costeador" },
  { tabla: "inventory_count_items", columna: "inventoryCountId", padre: "inventory_counts" },
  { tabla: "planning_run_items", columna: "planningRunId", padre: "planning_runs" },
  { tabla: "portioning_outputs", columna: "portioningEntryId", padre: "portioning_entries" },
  { tabla: "purchase_order_items", columna: "purchaseOrderId", padre: "purchase_orders" },
  { tabla: "recipe_items", columna: "recipeId", padre: "recipes" },
  { tabla: "requisicion_items", columna: "requisicionId", padre: "requisiciones" },
  { tabla: "sale_ticket_items", columna: "ticketId", padre: "sale_tickets" },
  { tabla: "store_order_items", columna: "storeOrderId", padre: "store_orders" },
  { tabla: "transformation_template_outputs", columna: "templateId", padre: "transformation_templates" },
];

/**
 * Las tablas con organizationId, en el orden en que se vacian: primero las que apuntan a otras.
 *
 * El orden no se escribio a mano, salio de ordenar las llaves foraneas de la base. Por eso
 * cost_groups va hasta el final (las categorias apuntan ahi) y account_movements de primero.
 */
export const TABLAS_DEL_NEGOCIO: string[] = [
  "account_movements",
  "supplier_payments",
  "sale_deposits",
  "product_presentations",
  "portioning_entries",
  "inventory_count_item_changes",
  "expenses",
  "audit_comments",
  "waste_entries",
  "transformation_templates",
  "supplier_order_lines",
  "supplier_item_mappings",
  "recipe_activities",
  "purchases",
  "products",
  "production_entries",
  "dish_aliases",
  "daily_sales",
  "daily_sale_changes",
  "costeador",
  "account_activities",
  "store_orders",
  "sale_tickets",
  "requisiciones",
  "recipes",
  "purchase_orders",
  "purchase_documents",
  "purchase_activities",
  "planning_runs",
  "inventory_counts",
  "import_batches",
  "accounts",
  "users",
  "suppliers",
  "sucursales",
  "recipe_categories",
  "product_categories",
  "expense_categories",
  "cost_groups",
];
