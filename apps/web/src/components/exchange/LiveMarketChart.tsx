'use client';

import React, { useEffect, useRef, useState } from 'react';
import { TrendingUp, BarChart2, Activity, Globe } from 'lucide-react';

interface LiveMarketChartProps {
  defaultSymbol?: string;
}

export function LiveMarketChart({ defaultSymbol = 'BINANCE:BNBUSDT' }: LiveMarketChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [selectedPair, setSelectedPair] = useState<string>(defaultSymbol);

  const availablePairs = [
    { label: 'BNB / USDT (Binance)', symbol: 'BINANCE:BNBUSDT', network: 'BNB Chain Native' },
    { label: 'BTC / USDT (Binance)', symbol: 'BINANCE:BTCUSDT', network: 'Cross-Chain Reference' },
    { label: 'ETH / USDT (Binance)', symbol: 'BINANCE:ETHUSDT', network: 'Cross-Chain Reference' },
  ];

  useEffect(() => {
    if (!containerRef.current) return;

    // Clear previous widget
    containerRef.current.innerHTML = '';

    const widgetContainer = document.createElement('div');
    widgetContainer.className = 'tradingview-widget-container__widget';
    widgetContainer.style.height = '100%';
    widgetContainer.style.width = '100%';
    containerRef.current.appendChild(widgetContainer);

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.type = 'text/javascript';
    script.async = true;
    script.innerHTML = JSON.stringify({
      autosize: true,
      symbol: selectedPair,
      interval: '15',
      timezone: 'Etc/UTC',
      theme: 'dark',
      style: '1',
      locale: 'en',
      enable_publishing: false,
      backgroundColor: 'rgba(14, 22, 38, 1)',
      gridColor: 'rgba(255, 255, 255, 0.05)',
      hide_top_toolbar: false,
      hide_legend: false,
      save_image: false,
      calendar: false,
      hide_volume: false,
      support_host: 'https://www.tradingview.com',
    });

    containerRef.current.appendChild(script);

    return () => {
      if (containerRef.current) {
        containerRef.current.innerHTML = '';
      }
    };
  }, [selectedPair]);

  return (
    <div className="p-6 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-prominent)] shadow-2xl space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-[var(--border-subtle)]">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-amber-400" />
            <h3 className="text-lg font-extrabold text-white">Live Decentralized Market Analytics</h3>
          </div>
          <p className="text-xs text-secondary">
            Real-time market depth and price action for BNB Smart Chain ecosystem assets.
          </p>
        </div>

        {/* Pair Switcher */}
        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)]">
          {availablePairs.map((pair) => (
            <button
              key={pair.symbol}
              onClick={() => setSelectedPair(pair.symbol)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                selectedPair === pair.symbol
                  ? 'bg-amber-400 text-black shadow-md'
                  : 'text-secondary hover:text-white'
              }`}
            >
              {pair.label.split(' ')[0]}
            </button>
          ))}
        </div>
      </div>

      {/* Chart Viewport */}
      <div className="w-full h-[450px] sm:h-[500px] rounded-2xl overflow-hidden border border-[var(--border-subtle)] bg-[#0E1626]">
        <div ref={containerRef} className="tradingview-widget-container" style={{ height: '100%', width: '100%' }} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-[11px] text-secondary">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
          <span>Real-time Binance &amp; BNB Smart Chain oracle feed</span>
        </div>
        <div>
          LIORA contract: <span className="font-mono text-slate-300">0xE7B7...630A</span> (BEP-20)
        </div>
      </div>
    </div>
  );
}
