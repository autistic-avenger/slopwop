import { connection } from "next/server";
import { Suspense } from "react";
import LogDashboard from "@/components/LogDashboard";
import { getLogDashboardData } from "@/lib/analytics/store";

async function LiveLogContent() {
  await connection();
  const data = await getLogDashboardData();
  return <LogDashboard initialData={data} />;
}

export default function LogPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center px-4 linear-gradient-to-b">
          <div className="rounded-none border-2 border-black bg-[#ffdf5d] px-6 py-4 text-sm font-bold uppercase shadow-[5px_5px_0px_0px_#000]">
            Loading /log telemetry...
          </div>
        </div>
      }
    >
      <LiveLogContent />
    </Suspense>
  );
}
