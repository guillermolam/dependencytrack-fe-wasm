import { get } from "@spinframework/spin-variables";

addEventListener("fetch", (event) => {
  event.respondWith(handleRequest(event.request));
});

async function handleRequest(_request) {
  const config = {
    API_BASE_URL: get("api_base_url") || "",
    API_WITH_CREDENTIALS: get("api_with_credentials") === "true",
    OIDC_ISSUER: get("oidc_issuer") || "",
    OIDC_CLIENT_ID: get("oidc_client_id") || "",
    OIDC_SCOPE: get("oidc_scope") || "openid profile email",
    OIDC_FLOW: get("oidc_flow") || "code",
    OIDC_LOGIN_BUTTON_TEXT: get("oidc_login_button_text") || "",
    VERSION: "5.2.0"
  };

  return new Response(JSON.stringify(config, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store, no-cache, must-revalidate"
    }
  });
}
