"use client";

import React, { useState } from "react";

export interface NavItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  badge?: string | number;
}

export interface AppShellProps {
  brandTitle?: string;
  brandSubtitle?: string;
  navItems: NavItem[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  userInitials?: string;
  userEmail?: string;
  userRole?: string;
  onLogout?: () => void;
  children: React.ReactNode;
}

export function AppShell({
  brandTitle = "Production Planner",
  brandSubtitle = "Bakery Operations",
  navItems,
  activeTab,
  onSelectTab,
  userInitials = "RA",
  userEmail = "rajworld0998@gmail.com",
  userRole = "SUPER_ADMIN",
  onLogout,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white dark:bg-neutral-900">
      {/* Top Brand Header (fixed inside sidebar) */}
      <div className="flex shrink-0 items-center justify-between border-b border-[#ece4d8] px-4 py-4 dark:border-neutral-800">
        <div className="min-w-0">
          <p className="truncate text-base font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
            {brandTitle}
          </p>
          <p className="truncate text-xs font-medium text-neutral-500 dark:text-neutral-400">
            {brandSubtitle}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-100 lg:hidden dark:hover:bg-neutral-800"
          aria-label="Close sidebar"
        >
          ✕
        </button>
      </div>

      {/* Navigation Tabs (scrolls independently if list gets long) */}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3">
        {navItems.map((item) => {
          const isActive = item.id === activeTab;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                setMobileOpen(false);
              }}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition-colors ${
                isActive
                  ? "bg-[#d95d1e] text-white shadow-sm"
                  : "text-neutral-700 hover:bg-[#f7f2ea] dark:text-neutral-300 dark:hover:bg-neutral-800"
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                {item.icon && <span className="shrink-0">{item.icon}</span>}
                <span className="truncate">{item.label}</span>
              </span>
              {item.badge !== undefined && (
                <span
                  className={`ml-2 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    isActive
                      ? "bg-white/20 text-white"
                      : "bg-[#efe9df] text-neutral-700 dark:bg-neutral-700 dark:text-neutral-200"
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Profile + Logout (frozen at bottom of sidebar) */}
      <div className="shrink-0 border-t border-[#ece4d8] p-4 dark:border-neutral-800">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#dfd5c7] bg-[#f1eae0] text-sm font-bold text-neutral-900 dark:border-neutral-700 dark:bg-neutral-700 dark:text-white">
            {userInitials}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-bold text-neutral-900 dark:text-neutral-100">
              {userEmail}
            </p>
            <span className="mt-0.5 inline-flex rounded-md bg-[#efe9df] px-2 py-0.5 text-[10px] font-bold tracking-wide text-neutral-700 uppercase dark:bg-neutral-800 dark:text-neutral-300">
              {userRole}
            </span>
          </div>
        </div>

        {onLogout && (
          <button
            type="button"
            onClick={onLogout}
            className="mt-3 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-semibold text-neutral-600 transition-colors hover:bg-[#f7f2ea] hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
          >
            <span aria-hidden="true">↪</span>
            Logout
          </button>
        )}
      </div>
    </div>
  );

  return (
    /* h-screen + overflow-hidden keeps sidebar frozen; ONLY <main> scrolls */
    <div className="flex h-screen w-full overflow-hidden bg-[#fbf8f3] dark:bg-neutral-950">
      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Mobile slide-over drawer */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 transform border-r border-[#ece4d8] transition-transform duration-200 lg:hidden dark:border-neutral-800 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Desktop frozen sidebar */}
      <aside className="hidden h-full w-64 shrink-0 border-r border-[#ece4d8] lg:flex lg:flex-col dark:border-neutral-800">
        {sidebarContent}
      </aside>

      {/* Right column: mobile top bar + independently scrolling main area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex shrink-0 items-center justify-between border-b border-[#ece4d8] bg-white px-4 py-3 lg:hidden dark:border-neutral-800 dark:bg-neutral-900">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-lg border border-[#e6ddd0] px-2.5 py-1.5 text-sm font-bold text-neutral-800 dark:border-neutral-700 dark:text-neutral-100"
            aria-label="Open menu"
          >
            ☰ Menu
          </button>
          <span className="truncate text-sm font-bold text-neutral-900 dark:text-neutral-100">
            {brandTitle}
          </span>
          <div className="w-12" />
        </header>

        <main className="min-w-0 flex-1 overflow-y-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

export default AppShell;
