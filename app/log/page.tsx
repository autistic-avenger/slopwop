import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import LogDashboard from "@/components/LogDashboard";
import LogLoginGate from "@/components/LogLoginGate";
import {
  isLogAuthenticatedFromCookies,
  isLogPasswordConfigured,
} from "@/lib/analytics/auth";
import { getLogDashboardData } from "@/lib/analytics/store";

async function LiveLogContent() {
  await connection();

  if (!isLogPasswordConfigured()) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 linear-gradient-to-b">
        <div className="max-w-sm rounded-none border-2 border-black bg-[#ff9ec7] p-6 text-left shadow-[6px_6px_0px_0px_#000]">
          <h1 className="text-lg font-extrabold text-black">
            /log is disabled
          </h1>
          <p className="mt-2 text-sm font-semibold text-black/80">
            Set <code className="border border-black bg-white px-1">LOG_PASSWORD</code>{" "}
            in your environment variables and redeploy or restart the server to
            enable access.
          </p>
          <Link
            href="/"
            className="mt-4 inline-block rounded-none border-2 border-black bg-white px-4 py-2 text-xs font-bold tracking-wide text-black uppercase shadow-[3px_3px_0px_0px_#000]"
          >
            Back to App
          </Link>
        </div>
      </div>
    );
  }

  const authenticated = await isLogAuthenticatedFromCookies();
  if (!authenticated) {
    return <LogLoginGate />;
  }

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
