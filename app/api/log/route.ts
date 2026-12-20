import { connection } from "next/server";
import { getLogDashboardData } from "@/lib/analytics/store";

export async function GET() {
  await connection();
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
