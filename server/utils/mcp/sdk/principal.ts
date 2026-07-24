export type AdminPrincipal = { kind: "admin"; subject: "admin" };
export type OAuthUserPrincipal = {
  kind: "user";
  userId: string;
  clientId: string;
  scopes: string[];
};
export type Principal = AdminPrincipal | OAuthUserPrincipal;
