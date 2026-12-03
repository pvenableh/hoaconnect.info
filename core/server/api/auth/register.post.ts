import {
  createDirectus,
  rest,
  createUser,
  authentication,
  login,
  readMe,
} from "@directus/sdk";
import { DIRECTUS_EMAIL_OFF } from "#core/shared/notifications/preferences";
import { publicErrorMessage } from "#core/server/utils/public-error-message";

export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const { email, password, first_name, last_name, phone } = body;

  if (!email || !password || !first_name || !last_name) {
    throw createError({
      statusCode: 400,
      statusMessage: "Email, password, first name, and last name are required",
    });
  }

  try {
    const config = useRuntimeConfig();
    const adminClient = getTypedDirectus();

    // Self-signups get the regular Member role (front-facing access only). They
    // are NOT an org member until an admin approves their join request, so org
    // access stays gated by hoa_members regardless. (Previously this hardcoded
    // the HOA Admin role id — a privilege-escalation bug.)
    const DEFAULT_MEMBER_ROLE_ID =
      (config.public.directusRoleMember as string) || "558b04ed-fdcc-48c2-9cd0-977cccf988b9";

    // Create the user
    // `phone` is a custom field on directus_users not present in the generated
    // DirectusUser type; passing a non-literal payload sidesteps the excess
    // property check without changing the request.
    const newUserPayload = {
      email,
      password,
      first_name,
      last_name,
      phone: phone || null,
      role: DEFAULT_MEMBER_ROLE_ID,
      status: "active" as const,
      ...DIRECTUS_EMAIL_OFF,
    };
    const newUser = await adminClient.request(createUser(newUserPayload));

    // Auto-login after registration
    const authClient = createDirectus(config.directus.url).with(rest());
    // mode:"json" so the refresh token is returned in the body (SDK default is
    // "cookie", which omits it → sessions that can't refresh). See login.post.ts.
    const authResult = await authClient.request(login({ email, password }, { mode: "json" }));

    if (!authResult.access_token) {
      throw new Error("Auto-login failed after registration");
    }

    // Create authenticated client to fetch user data
    const userClient = createDirectus(config.directus.url)
      .with(rest())
      .with(authentication("json"));

    await userClient.setToken(authResult.access_token);

    const userData = await userClient.request(
      readMe({
        fields: ["*", "role"],
      })
    );

    // Set user session
    await setUserSession(event, {
      user: {
        id: userData.id,
        email: userData.email,
        firstName: userData.first_name,
        lastName: userData.last_name,
        role: userData.role,
        provider: "local",
      },
      loggedInAt: Date.now(),
      expiresAt: Date.now() + (authResult.expires || 900) * 1000, // Convert seconds to milliseconds
      secure: {
        directusAccessToken: authResult.access_token,
        directusRefreshToken: authResult.refresh_token!,
      },
    });

    return {
      success: true,
      user: {
        id: userData.id,
        email: userData.email,
        firstName: userData.first_name,
        lastName: userData.last_name,
        role: userData.role,
      },
    };
  } catch (error: any) {
    console.error("Registration error:", error);

    if (
      error.message?.includes("unique") ||
      error.message?.includes("duplicate")
    ) {
      throw createError({
        statusCode: 400,
        statusMessage: "An account with this email already exists",
      });
    }

    throw createError({
      statusCode: 400,
      statusMessage: publicErrorMessage(error, "Registration failed"),
    });
  }
});
