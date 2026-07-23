"use client";

/**
 * Leads-per-day area chart for the overview (recharts via the shadcn chart
 * wrapper). Series colour is the amber `--chart-1` token, injected as `--color-*`
 * by ChartContainer. Client component because recharts renders in the browser.
 */

import { Area, AreaChart, CartesianGrid, XAxis } from "recharts";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";

const chartConfig = {
  count: { label: "Leads", color: "var(--chart-1)" },
} satisfies ChartConfig;

// Short weekday+day label, e.g. "Mon 14".
const tickFmt = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
});

export function LeadsTrendChart({
  data,
}: {
  data: { date: string; count: number }[];
}) {
  return (
    <ChartContainer
      config={chartConfig}
      className="aspect-auto h-[220px] w-full"
    >
      <AreaChart data={data} margin={{ left: 4, right: 8, top: 8 }}>
        <defs>
          <linearGradient id="fillLeads" x1="0" y1="0" x2="0" y2="1">
            <stop
              offset="5%"
              stopColor="var(--color-count)"
              stopOpacity={0.35}
            />
            <stop
              offset="95%"
              stopColor="var(--color-count)"
              stopOpacity={0.02}
            />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="date"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={24}
          tickFormatter={(value: string) =>
            tickFmt.format(new Date(`${value}T00:00:00`))
          }
        />
        <ChartTooltip
          cursor={false}
          content={
            <ChartTooltipContent
              labelFormatter={(_, payload) => {
                const raw = payload?.[0]?.payload?.date as string | undefined;
                return raw
                  ? new Intl.DateTimeFormat("en-GB", {
                      weekday: "long",
                      day: "numeric",
                      month: "short",
                    }).format(new Date(`${raw}T00:00:00`))
                  : "";
              }}
            />
          }
        />
        <Area
          dataKey="count"
          type="monotone"
          fill="url(#fillLeads)"
          stroke="var(--color-count)"
          strokeWidth={2}
        />
      </AreaChart>
    </ChartContainer>
  );
}
