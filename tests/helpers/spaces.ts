import type { Space } from "../../src/contractbook/client.js";
import type { Route } from "./fake-fetch.js";

export const companyId = "c0a1b2c3-d4e5-4f60-8a7b-8c9d0e1f2a3b";
export const otherCompanyId = "f9e8d7c6-b5a4-4392-8817-161514131211";

/** `GET /workspaces/:id` for a document space of the caller's company that is not being moved. */
export function spaceRoute(id: string, fields: Space = {}): Route {
  return {
    method: "GET",
    path: `/workspaces/${id}`,
    response: {
      id,
      name: "NDAs",
      type: "document",
      parent_id: null,
      company_id: companyId,
      is_being_moved: false,
      ...fields,
    },
  };
}

/** `GET /user`, which the tools read the caller's company from. */
export function currentUserRoute(company: string | null = companyId): Route {
  return { method: "GET", path: "/user", response: { user: { company_id: company } } };
}

/** `GET /workspaces/:id/ancestors`: the space and the spaces above it, top first. */
export function ancestorsRoute(
  id: string,
  chain: { id: string; name: string; company_id?: string | null }[],
): Route {
  return { method: "GET", path: `/workspaces/${id}/ancestors`, response: chain };
}

/**
 * `GET /workspaces/:id/children` as the space checks read it: the API marks the sub-spaces of
 * another company's space as external, and answers 404 for another company's space the caller
 * can't view.
 */
export function childrenRoute(id: string, owner: "own" | "other" | "hidden"): Route {
  const path = `/workspaces/${id}/children`;
  if (owner === "hidden") {
    return {
      method: "GET",
      path,
      status: 404,
      response: { error: { type: "resource not found" } },
    };
  }
  return {
    method: "GET",
    path,
    response: [
      { id: `${id}-child`, name: "Below", type: "document", is_external: owner === "other" },
    ],
  };
}
