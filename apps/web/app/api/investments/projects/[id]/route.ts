import { createInvestmentProjectionRepository, toTorontoDateIso } from "@athena/database";
import { UnauthenticatedError } from "../../../../../lib/server/auth-session";
import { withAuthenticatedDatabase } from "../../../../../lib/server/owner-database";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request, context: { readonly params: Promise<{ readonly id: string }> }): Promise<Response> {
  const { id } = await context.params;
  const asOf = new URL(request.url).searchParams.get("asOf") ?? toTorontoDateIso();
  const date = new Date(`${asOf}T00:00:00Z`);
  if (!uuid.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== asOf) {
    return Response.json({ error: "Invalid project request." }, { status: 400, headers });
  }
  try {
    const data = await withAuthenticatedDatabase((database, user) => createInvestmentProjectionRepository(database).getProject(user.owner.id, id, asOf), { requireTwoFactor: true });
    return data ? Response.json({ data }, { headers }) : Response.json({ error: "Project not found." }, { status: 404, headers });
  } catch (error) {
    const mfaRequired = error && typeof error === "object" && "digest" in error && typeof error.digest === "string" && error.digest.startsWith("NEXT_REDIRECT;");
    const status = error instanceof UnauthenticatedError ? 401 : mfaRequired ? 403 : 500;
    return Response.json({ error: status === 401 ? "Authentication required." : status === 403 ? "Additional authentication required." : "Project details are unavailable." }, { status, headers });
  }
}
