import {
  buildLogAuthCookieHeader,
  buildLogClearCookieHeader,
  createLogSessionToken,
  isLogPasswordConfigured,
  verifyLogPassword,
} from "@/lib/analytics/auth";

export async function POST(request: Request) {
  if (!isLogPasswordConfigured()) {
    return Response.json(
      { error: "LOG_PASSWORD is not configured on the server." },
      { status: 503 }
    );
  }

  let body: { password?: unknown } = {};
  try {
    body = (await request.json()) as { password?: unknown };
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (typeof body.password !== "string" || !body.password) {
    return Response.json({ error: "Please enter a password." }, { status: 400 });
  }

  if (!verifyLogPassword(body.password)) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    return Response.json({ error: "Incorrect password." }, { status: 401 });
  }

  const token = createLogSessionToken();
  return Response.json(
    { ok: true },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "Set-Cookie": buildLogAuthCookieHeader(token),
      },
    }
  );
}

export async function DELETE() {
  return Response.json(
    { ok: true },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "Set-Cookie": buildLogClearCookieHeader(),
      },
    }
  );
}
