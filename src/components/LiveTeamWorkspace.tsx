"use client";

import React from "react";

export type UserRole = "SUPER_ADMIN" | "ADMIN" | "EDITOR" | "VIEWER" | string;

export interface ActiveTeamMember {
  id: string;
  initials: string;
  email: string;
  role: UserRole;
  activeTab: string;
  lastSeenLabel: string;
  isOnline: boolean;
  lastActionTitle: string;
  lastActionDetail: string;
  rowSum: number;
  dispatch: number;
  netPo: number;
  isBalanced: boolean;
}

export interface ActivityFeedItem {
  id: string;
  email: string;
  role: UserRole;
  timestamp: string;
  actionType: string;
  description: string;
}

export interface LiveMonitoringSectionProps {
  members: ActiveTeamMember[];
  activities: ActivityFeedItem[];
}

function formatNumber(val: number): string {
  return new Intl.NumberFormat("en-IN").format(val);
}

export function LiveMonitoringSection({
  members,
  activities,
}: LiveMonitoringSectionProps) {
  const onlineCount = members.filter((m) => m.isOnline).length;

  return (
    <section className="w-full rounded-2xl bg-[#fbf8f3] p-4 sm:p-6 dark:bg-neutral-950">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* LEFT CARD: Live Team Workspace */}
        <div className="flex min-w-0 flex-col rounded-2xl border border-[#ece4d8] bg-white p-5 shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
          {/* Card Header */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
                Live Team Workspace
              </h2>
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
                </span>
                {onlineCount} Online
              </span>
            </div>

            <span className="inline-flex items-center rounded-full border border-[#e6ddd0] bg-[#f7f2ea] px-3 py-1 text-[11px] font-bold tracking-wide text-neutral-700 uppercase dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">
              Super Admin Monitor
            </span>
          </div>

          {/* Active Member Cards */}
          <div className="flex flex-col gap-3">
            {members.map((member) => (
              <div
                key={member.id}
                className="flex min-w-0 flex-col gap-3.5 rounded-xl border border-[#e8dfd3] bg-[#f8f4ed] p-4 dark:border-neutral-800 dark:bg-neutral-800/60"
              >
                {/* Row 1: Avatar + Identity + Timestamp (no overlap, wraps cleanly) */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {/* Avatar with online indicator */}
                    <div className="relative shrink-0">
                      <div className="flex h-11 w-11 items-center justify-center rounded-full border border-[#dfd5c7] bg-[#f1eae0] text-sm font-bold text-neutral-900 dark:border-neutral-700 dark:bg-neutral-700 dark:text-white">
                        {member.initials}
                      </div>
                      {member.isOnline && (
                        <span
                          aria-label="Online"
                          className="absolute right-0 bottom-0 h-3 w-3 rounded-full border-2 border-[#f8f4ed] bg-emerald-500 dark:border-neutral-800"
                        />
                      )}
                    </div>

                    {/* Name/Email + Role & Tab pills */}
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-bold text-neutral-900 dark:text-neutral-100">
                          {member.email}
                        </span>
                        <span className="inline-flex shrink-0 items-center rounded-full bg-[#d95d1e] px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase">
                          {member.role}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded-md border border-[#e2d8ca] bg-[#efe9df] px-2 py-0.5 text-[11px] font-semibold text-neutral-700 dark:border-neutral-700 dark:bg-neutral-700/70 dark:text-neutral-200">
                          Tab: {member.activeTab}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Timestamp aligned cleanly */}
                  <span className="shrink-0 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                    {member.lastSeenLabel}
                  </span>
                </div>

                {/* Row 2: Last Action Snippet Box */}
                <div className="rounded-lg border border-[#e6ddd0] bg-white px-3.5 py-2.5 text-sm leading-relaxed text-neutral-700 break-words dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300">
                  <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                    Last Action: {member.lastActionTitle}
                  </span>{" "}
                  — <span className="break-all sm:break-words">{member.lastActionDetail}</span>
                </div>

                {/* Row 3: Mini KPI Stat Grid */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-lg border border-[#e6ddd0] bg-[#f4efe7] px-3 py-2 dark:border-neutral-700 dark:bg-neutral-900/70">
                    <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      Row Sum
                    </p>
                    <p className="text-base font-bold text-neutral-900 tabular-nums dark:text-neutral-100">
                      {formatNumber(member.rowSum)}
                    </p>
                  </div>

                  <div className="rounded-lg border border-[#e6ddd0] bg-[#f4efe7] px-3 py-2 dark:border-neutral-700 dark:bg-neutral-900/70">
                    <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      Dispatch
                    </p>
                    <p className="text-base font-bold text-[#c24d13] tabular-nums dark:text-orange-400">
                      {formatNumber(member.dispatch)}
                    </p>
                  </div>

                  <div className="rounded-lg border border-[#e6ddd0] bg-[#f4efe7] px-3 py-2 dark:border-neutral-700 dark:bg-neutral-900/70">
                    <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      Net PO
                    </p>
                    <p className="text-base font-bold text-neutral-900 tabular-nums dark:text-neutral-100">
                      {formatNumber(member.netPo)}
                    </p>
                  </div>

                  <div
                    className={`flex items-center justify-center rounded-lg border px-3 py-2 text-sm font-bold ${
                      member.isBalanced
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-400"
                        : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-400"
                    }`}
                  >
                    <span className="mr-1.5" aria-hidden="true">
                      {member.isBalanced ? "✓" : "!"}
                    </span>
                    {member.isBalanced ? "Balanced" : "Check Diff"}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* RIGHT CARD: Live Activity Feed */}
        <div className="flex min-w-0 flex-col rounded-2xl border border-[#ece4d8] bg-white p-5 shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
          {/* Card Header */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
              Live Activity Feed
            </h2>
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#c24d13] dark:text-orange-400">
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
              </svg>
              Real-Time Feed
            </span>
          </div>

          {/* Timeline List */}
          <div className="relative flex flex-col gap-4 pl-6">
            {/* Vertical timeline line */}
            <div
              className="absolute top-3 bottom-3 left-[7px] w-px bg-[#e6ddd0] dark:bg-neutral-700"
              aria-hidden="true"
            />

            {activities.map((item, idx) => (
              <div key={item.id} className="relative min-w-0">
                {/* Timeline dot */}
                <span
                  className={`absolute top-4 -left-6 h-3 w-3 rounded-full border-2 border-white dark:border-neutral-900 ${
                    idx === 0 ? "bg-[#d95d1e]" : "bg-neutral-300 dark:bg-neutral-600"
                  }`}
                  aria-hidden="true"
                />

                <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-[#e8dfd3] border-l-4 border-l-[#d95d1e] bg-[#f8f4ed] p-4 dark:border-neutral-800 dark:border-l-[#d95d1e] dark:bg-neutral-800/60">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-bold text-neutral-900 dark:text-neutral-100">
                        {item.email}
                      </span>
                      <span className="inline-flex shrink-0 items-center rounded-full border border-[#ddd3c5] bg-[#ece5da] px-2 py-0.5 text-[10px] font-bold tracking-wide text-neutral-700 uppercase dark:border-neutral-700 dark:bg-neutral-700 dark:text-neutral-200">
                        {item.role}
                      </span>
                    </div>
                    <span className="shrink-0 text-xs font-medium text-neutral-500 tabular-nums dark:text-neutral-400">
                      {item.timestamp}
                    </span>
                  </div>

                  <div className="flex items-start gap-2.5">
                    <span
                      className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-orange-100 text-[#c24d13] dark:bg-orange-950/60 dark:text-orange-400"
                      aria-hidden="true"
                    >
                      <svg
                        className="h-3.5 w-3.5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                        <line x1="12" y1="18" x2="12" y2="12" />
                        <polyline points="9 15 12 12 15 15" />
                      </svg>
                    </span>
                    <p className="min-w-0 text-sm leading-relaxed text-neutral-700 break-words dark:text-neutral-300">
                      <span className="font-bold text-neutral-900 dark:text-neutral-100">
                        {item.actionType}:
                      </span>{" "}
                      <span className="break-all sm:break-words">{item.description}</span>
                    </p>
                  </div>
                </div>
              </div>
            ))}

            {/* Footer listening state */}
            <div className="relative pt-1">
              <span
                className="absolute top-2.5 -left-6 h-2.5 w-2.5 rounded-full bg-neutral-300 dark:bg-neutral-600"
                aria-hidden="true"
              />
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                Feed active — listening for real-time team updates
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default LiveMonitoringSection;
