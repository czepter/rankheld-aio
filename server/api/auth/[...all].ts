import { auth } from "~~/server/utils/auth";
import { AUTH_PRIVATE_NO_STORE } from "~~/shared/utils/auth-cache-routes";

export default defineEventHandler(async (event) => {
  const response = await auth.handler(toWebRequest(event));
  try {
    response.headers.set("cache-control", AUTH_PRIVATE_NO_STORE);
    return response;
  } catch {
    const headers = new Headers(response.headers);
    headers.set("cache-control", AUTH_PRIVATE_NO_STORE);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
});
