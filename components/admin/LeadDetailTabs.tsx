"use client";

import { type ReactNode, useEffect, useState } from "react";
import { Tabs } from "@/components/ui/tabs";

type LeadDetailTabsProps = {
  activeTab: string;
  children: ReactNode;
};

export default function LeadDetailTabs({
  activeTab: requestedTab,
  children,
}: LeadDetailTabsProps) {
  const [activeTab, setActiveTab] = useState(requestedTab);

  useEffect(() => {
    setActiveTab(requestedTab);
  }, [requestedTab]);

  const handleTabChange = (value: string | null) => {
    if (value === null) return;

    const nextTab = String(value);
    setActiveTab(nextTab);

    const url = new URL(window.location.href);
    if (nextTab === "overview") {
      url.searchParams.delete("tab");
    } else {
      url.searchParams.set("tab", nextTab);
    }
    url.hash = "";
    window.history.replaceState(window.history.state, "", url);
  };

  return (
    <Tabs
      value={activeTab}
      onValueChange={handleTabChange}
      data-active-tab={activeTab}
      className="min-w-0 gap-5"
    >
      {children}
    </Tabs>
  );
}
