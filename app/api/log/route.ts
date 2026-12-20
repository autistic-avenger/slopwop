import { connection } from "next/server";
import {
  isLogAuthenticatedFromRequest,
  isLogPasswordConfigured,
} from "@/lib/analytics/auth";
import { getLogDashboardData } from "@/lib/analytics/store";

export async function GET(request: Request) {
  await connection();

  if (!isLogPasswordConfigured()) {
    return Response.json(
      { error: "LOG_PASSWORD is not configured on the server." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (!isLogAuthenticatedFromRequest(request)) {
    return Response.json(
      { error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const data = await getLogDashboardData();
    return Response.json(data, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("Failed to load /api/log data:", err);
    return Response.json(
      { error: "Failed to load analytics data." },
      { status: 500 }
    );
  }
}
