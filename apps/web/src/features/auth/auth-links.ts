/** Links between sign-in screens keep `next`, so people still land where they were heading. */
export function authLink(
  path: string,
  params: { next?: string | null; email?: string | null } = {},
): string {
  const query = new URLSearchParams();
  if (params.email) query.set("email", params.email);
  if (params.next) query.set("next", params.next);
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}
