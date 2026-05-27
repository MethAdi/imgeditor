"use client";

import { useEffect, useState } from "react";
import { clearEvents, getEvents, type AnalyticsEvent } from "@/lib/analytics";

function summarize(events: AnalyticsEvent[]) {
  const toolMap = new Map<string, number>(); //how many toimes tool was used
  const actionMap = new Map<string, { count: number; totalMs: number }>();  //creates a map to track per action

  let totalDurationMs = 0;

  for (const event of events) {
    toolMap.set(event.tool, (toolMap.get(event.tool) ?? 0) + 1);

    const current = actionMap.get(event.action) ?? { count: 0, totalMs: 0 };
    current.count += 1;
    current.totalMs += event.durationMs ?? 0;
    actionMap.set(event.action, current);

    totalDurationMs += event.durationMs ?? 0;    // total dueration
  }

  const toolRows = [...toolMap.entries()]
    .map(([tool, count]) => ({ tool, count }))           //  gives highest used tool first
    .sort((a, b) => b.count - a.count);

  const actionRows = [...actionMap.entries()]
    .map(([action, value]) => ({
      action,
      count: value.count,
      totalMin: (value.totalMs / 60000).toFixed(2),
      avgMs: value.count > 0 ? Math.round(value.totalMs / value.count) : 0,
    }))
    .sort((a, b) => b.count - a.count);              // sorts most used action

  return {
    totalDurationMs,
    toolRows,
    actionRows,
    maxToolCount: Math.max(1, ...toolRows.map((row) => row.count)),
    uniqueTools: new Set(events.map((event) => event.tool)).size,
    uniqueFeatures: new Set(events.map((event) => event.action)).size,
  };
}

export default function AnalyticsPage() {
  const [events, setEvents] = useState<AnalyticsEvent[]>([]);

  const loadEvents = () => {
    setEvents(getEvents());
  };

  useEffect(() => {
    loadEvents();
  }, []);

  const {
    totalDurationMs,
    toolRows,
    actionRows,
    maxToolCount,
    uniqueTools,
    uniqueFeatures,
  } = summarize(events);

  const handleRefresh = () => loadEvents();

  const handleClear = () => {
    clearEvents();
    loadEvents();
  };

  return (
    <main className="min-h-screen bg-zinc-100 p-6 text-zinc-900">
      <div className="mx-auto max-w-6xl rounded-3xl bg-white p-8 shadow-lg">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold">Activity Analytics Dashboard</h1>
            <p className="text-sm text-zinc-500">
              Tool usage counts and time spent per feature.
            </p>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              className="rounded-full border border-zinc-300 px-4 py-2 text-sm font-semibold hover:bg-zinc-100"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="rounded-full border border-red-300 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50"
            >
              Clear Data
            </button>
          </div>
        </div>

        <div className="mb-8 grid gap-4 md:grid-cols-4">
          <MetricCard label="Total Events" value={String(events.length)} />
          <MetricCard label="Unique Tools" value={String(uniqueTools)} />
          <MetricCard label="Unique Features" value={String(uniqueFeatures)} />
          <MetricCard
            label="Total Minutes"
            value={(totalDurationMs / 60000).toFixed(2)}
          />
        </div>

        <section className="mb-10">
          <h2 className="mb-3 text-xl font-semibold">Tool Usage Count</h2>
          <div className="space-y-3">
            {toolRows.length === 0 && (
              <p className="text-sm text-zinc-500">No events yet.</p>
            )}
            {toolRows.map((row) => (
              <div key={row.tool}>
                <div className="mb-1 flex justify-between text-sm">
                  <span className="font-medium">{row.tool}</span>
                  <span>{row.count}</span>
                </div>
                <div className="h-2 rounded-full bg-zinc-200">
                  <div
                    className="h-2 rounded-full bg-zinc-900"
                    style={{ width: `${(row.count / maxToolCount) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section>
          <h2 className="mb-3 text-xl font-semibold">Feature Time Breakdown</h2>
          <div className="overflow-x-auto rounded-xl border border-zinc-200">
            <table className="w-full text-left text-sm">
              <thead className="bg-zinc-50">
                <tr>
                  <th className="px-4 py-3">Feature</th>
                  <th className="px-4 py-3">Times Used</th>
                  <th className="px-4 py-3">Total Minutes</th>
                  <th className="px-4 py-3">Avg Duration (ms)</th>
                </tr>
              </thead>
              <tbody>
                {actionRows.length === 0 && (
                  <tr>
                    <td className="px-4 py-4 text-zinc-500" colSpan={4}>
                      No feature analytics yet.
                    </td>
                  </tr>
                )}
                {actionRows.map((row) => (
                  <tr key={row.action} className="border-t border-zinc-100">
                    <td className="px-4 py-3 font-medium">{row.action}</td>          
                    <td className="px-4 py-3">{row.count}</td>
                    <td className="px-4 py-3">{row.totalMin}</td>
                    <td className="px-4 py-3">{row.avgMs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-zinc-200 p-4">
      <p className="text-sm text-zinc-500">{label}</p>
      <p className="text-2xl font-bold">{value}</p>
    </div>
  );
}
