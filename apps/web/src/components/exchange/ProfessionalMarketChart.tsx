'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  TrendingUp,
  TrendingDown,
  Clock,
  Activity,
  Layers,
  Info,
  RefreshCw,
  AlertCircle,
  ExternalLink,
  ChevronDown,
  BarChart2
} from 'lucide-react';

export type SupportedAsset = 'BNB' | 'BTC' | 'ETH' | 'LIORA';
export type Timeframe = '1H' | '24H' | '7D' | '1M' | '1Y';

interface AssetConfig {
  symbol: SupportedAsset;
  pairLabel: string;
  binanceSymbol: string | null;
  name: string;
  network: string;
  icon: string;
  isPreLaunch?: boolean;
}

const ASSETS: Record<SupportedAsset, AssetConfig> = {
  BNB: {
    symbol: 'BNB',
    pairLabel: 'BNB / USDT',
    binanceSymbol: 'BNBUSDT',
    name: 'BNB Chain Native',
    network: 'BNB Smart Chain (Mainnet)',
    icon: '🟡',
  },
  BTC: {
    symbol: 'BTC',
    pairLabel: 'BTC / USDT',
    binanceSymbol: 'BTCUSDT',
    name: 'Bitcoin',
    network: 'Market Reference',
    icon: '₿',
  },
  ETH: {
    symbol: 'ETH',
    pairLabel: 'ETH / USDT',
    binanceSymbol: 'ETHUSDT',
    name: 'Ethereum',
    network: 'Market Reference',
    icon: 'Ξ',
  },
  LIORA: {
    symbol: 'LIORA',
    pairLabel: 'LIORA / INR (Ref)',
    binanceSymbol: null,
    name: 'Liora Coin',
    network: 'BNB Smart Chain (BEP-20)',
    icon: '✨',
    isPreLaunch: true,
  },
};

const TIMEFRAME_CONFIG: Record<Timeframe, { interval: string; limit: number; label: string }> = {
  '1H': { interval: '1m', limit: 60, label: '1 Hour' },
  '24H': { interval: '15m', limit: 96, label: '24 Hours' },
  '7D': { interval: '2h', limit: 84, label: '7 Days' },
  '1M': { interval: '12h', limit: 60, label: '1 Month' },
  '1Y': { interval: '1w', limit: 52, label: '1 Year' },
};

interface PricePoint {
  time: number;
  price: number;
}

interface TickerData {
  lastPrice: number;
  priceChange: number;
  priceChangePercent: number;
  highPrice: number;
  lowPrice: number;
  volume: number;
  updatedAt: Date;
}

export function ProfessionalMarketChart() {
  const [selectedAsset, setSelectedAsset] = useState<SupportedAsset>('BNB');
  const [selectedTimeframe, setSelectedTimeframe] = useState<Timeframe>('24H');
  const [priceHistory, setPriceHistory] = useState<PricePoint[]>([]);
  const [ticker, setTicker] = useState<TickerData | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Hover Tooltip State
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const chartSvgRef = useRef<SVGSVGElement>(null);

  const asset = ASSETS[selectedAsset];

  // Fetch genuine market data from Binance Public API
  const fetchMarketData = useCallback(async () => {
    if (asset.isPreLaunch || !asset.binanceSymbol) {
      setIsLoading(false);
      setError(null);
      setPriceHistory([]);
      setTicker({
        lastPrice: 0.20,
        priceChange: 0,
        priceChangePercent: 0,
        highPrice: 0.20,
        lowPrice: 0.20,
        volume: 0,
        updatedAt: new Date(),
      });
      return;
    }

    setIsLoading(true);
    setError(null);

    const tf = TIMEFRAME_CONFIG[selectedTimeframe];

    try {
      // 1. Fetch 24hr Ticker
      const tickerRes = await fetch(
        `https://api.binance.com/api/v3/ticker/24hr?symbol=${asset.binanceSymbol}`
      );
      if (!tickerRes.ok) throw new Error(`Market ticker status: ${tickerRes.status}`);
      const tickerJson = await tickerRes.json();

      setTicker({
        lastPrice: parseFloat(tickerJson.lastPrice),
        priceChange: parseFloat(tickerJson.priceChange),
        priceChangePercent: parseFloat(tickerJson.priceChangePercent),
        highPrice: parseFloat(tickerJson.highPrice),
        lowPrice: parseFloat(tickerJson.lowPrice),
        volume: parseFloat(tickerJson.volume),
        updatedAt: new Date(),
      });

      // 2. Fetch Historical Klines
      const klineRes = await fetch(
        `https://api.binance.com/api/v3/klines?symbol=${asset.binanceSymbol}&interval=${tf.interval}&limit=${tf.limit}`
      );
      if (!klineRes.ok) throw new Error(`Klines status: ${klineRes.status}`);
      const klineData: any[] = await klineRes.json();

      const points: PricePoint[] = klineData.map((k) => ({
        time: k[0],
        price: parseFloat(k[4]), // Close price
      }));

      setPriceHistory(points);
    } catch (err: any) {
      console.warn('[MarketChart] Failed to fetch live Binance data:', err.message);
      setError('Live market data temporarily unavailable from public feed. Please retry shortly.');
    } finally {
      setIsLoading(false);
    }
  }, [selectedAsset, selectedTimeframe, asset]);

  useEffect(() => {
    fetchMarketData();
    const interval = setInterval(fetchMarketData, 30000); // 30s polling
    return () => clearInterval(interval);
  }, [fetchMarketData]);

  // Derived price stats
  const isPositive = (ticker?.priceChangePercent ?? 0) >= 0;
  const strokeColor = isPositive ? '#10B981' : '#F43F5E';
  const fillColor = isPositive ? 'rgba(16, 185, 129, 0.15)' : 'rgba(244, 63, 94, 0.15)';

  // SVG Chart Geometry
  const svgWidth = 800;
  const svgHeight = 320;
  const padding = { top: 20, right: 75, bottom: 35, left: 10 };

  const { pathData, areaData, minPrice, maxPrice, priceStep, xCoords } = useMemo(() => {
    if (priceHistory.length < 2) {
      return { pathData: '', areaData: '', minPrice: 0, maxPrice: 0, priceStep: 0, xCoords: [] };
    }

    const prices = priceHistory.map((p) => p.price);
    const rawMin = Math.min(...prices);
    const rawMax = Math.max(...prices);
    const spread = rawMax - rawMin || rawMin * 0.01;
    const min = rawMin - spread * 0.05;
    const max = rawMax + spread * 0.05;

    const innerWidth = svgWidth - padding.left - padding.right;
    const innerHeight = svgHeight - padding.top - padding.bottom;

    const coords = priceHistory.map((pt, i) => {
      const x = padding.left + (i / (priceHistory.length - 1)) * innerWidth;
      const y = padding.top + (1 - (pt.price - min) / (max - min)) * innerHeight;
      return { x, y, pt };
    });

    // Generate smooth SVG bezier line
    let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1];
      const curr = coords[i];
      const midX = (prev.x + curr.x) / 2;
      d += ` C ${midX.toFixed(1)} ${prev.y.toFixed(1)}, ${midX.toFixed(1)} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
    }

    // Generate area path
    const area = `${d} L ${coords[coords.length - 1].x.toFixed(1)} ${(svgHeight - padding.bottom).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(svgHeight - padding.bottom).toFixed(1)} Z`;

    return {
      pathData: d,
      areaData: area,
      minPrice: min,
      maxPrice: max,
      priceStep: (max - min) / 4,
      xCoords: coords,
    };
  }, [priceHistory]);

  // Handle Chart Hover
  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!chartSvgRef.current || xCoords.length === 0) return;
    const rect = chartSvgRef.current.getBoundingClientRect();
    const mouseX = ((e.clientX - rect.left) / rect.width) * svgWidth;

    // Find nearest point
    let nearestIdx = 0;
    let minDistance = Infinity;
    xCoords.forEach((c, idx) => {
      const dist = Math.abs(c.x - mouseX);
      if (dist < minDistance) {
        minDistance = dist;
        nearestIdx = idx;
      }
    });
    setHoverIndex(nearestIdx);
  };

  const handleMouseLeave = () => {
    setHoverIndex(null);
  };

  const hoveredPoint = hoverIndex !== null && xCoords[hoverIndex] ? xCoords[hoverIndex] : null;

  const formatPrice = (val: number) => {
    if (selectedAsset === 'LIORA') return `₹${val.toFixed(4)}`;
    if (val >= 1000) return `$${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (val >= 1) return `$${val.toFixed(2)}`;
    return `$${val.toFixed(6)}`;
  };

  const formatTime = (ts: number) => {
    const date = new Date(ts);
    if (selectedTimeframe === '1H' || selectedTimeframe === '24H') {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  };

  return (
    <div className="rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-prominent)] shadow-2xl overflow-hidden p-6 sm:p-8 space-y-6">
      {/* 1. Header: Asset Selector, Live Price, 24h Change & Timeframes */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 pb-6 border-b border-[var(--border-subtle)]">
        {/* Left: Asset Switcher & Live Price */}
        <div className="space-y-3">
          {/* Asset Pills */}
          <div className="flex flex-wrap items-center gap-2">
            {(Object.keys(ASSETS) as SupportedAsset[]).map((sym) => {
              const item = ASSETS[sym];
              const isSelected = selectedAsset === sym;
              return (
                <button
                  key={sym}
                  onClick={() => setSelectedAsset(sym)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--brand-accent)] text-black shadow-lg shadow-blue-500/20 scale-[1.02]'
                      : 'bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-secondary hover:text-white hover:border-slate-600'
                  }`}
                >
                  <span>{item.icon}</span>
                  <span>{item.symbol}</span>
                  {item.isPreLaunch && (
                    <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-400 text-black font-extrabold uppercase">
                      STAGED
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Asset Title & Live Price */}
          <div className="flex flex-wrap items-baseline gap-3 sm:gap-4">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              {hoveredPoint ? formatPrice(hoveredPoint.pt.price) : ticker ? formatPrice(ticker.lastPrice) : '---'}
            </h2>

            {/* Percentage Change Badge */}
            {!asset.isPreLaunch && ticker && (
              <div
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold ${
                  isPositive
                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                    : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                }`}
              >
                {isPositive ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                <span>
                  {isPositive ? '+' : ''}
                  {ticker.priceChangePercent.toFixed(2)}%
                </span>
                <span className="text-[10px] text-slate-400 font-normal">24h</span>
              </div>
            )}

            {asset.isPreLaunch && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                <Info className="w-3.5 h-3.5 text-amber-400" />
                <span>Pre-Launch Benchmark (₹0.2000 INR / $0.00236 USD)</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-secondary">
            <span>Pair: <strong className="text-white">{asset.pairLabel}</strong></span>
            <span>•</span>
            <span>Network: <strong className="text-slate-300">{asset.network}</strong></span>
            {ticker && !asset.isPreLaunch && (
              <>
                <span>•</span>
                <span>24h High: <strong className="text-white">{formatPrice(ticker.highPrice)}</strong></span>
                <span>•</span>
                <span>24h Low: <strong className="text-white">{formatPrice(ticker.lowPrice)}</strong></span>
              </>
            )}
          </div>
        </div>

        {/* Right: Timeframe Selector & Refresh */}
        <div className="flex flex-wrap items-center gap-2 self-start lg:self-center">
          {!asset.isPreLaunch && (
            <div className="flex items-center p-1 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)]">
              {(Object.keys(TIMEFRAME_CONFIG) as Timeframe[]).map((tf) => (
                <button
                  key={tf}
                  onClick={() => setSelectedTimeframe(tf)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    selectedTimeframe === tf
                      ? 'bg-blue-600 text-white shadow-md'
                      : 'text-secondary hover:text-white'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          )}

          <button
            onClick={fetchMarketData}
            disabled={isLoading}
            className="p-2.5 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-secondary hover:text-white transition-all cursor-pointer"
            title="Refresh live quote"
          >
            <RefreshCw className={`w-4 h-4 text-amber-400 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 2. Main Chart Viewport */}
      <div className="relative w-full rounded-2xl bg-[#0A101D] border border-[var(--border-subtle)] overflow-hidden min-h-[340px]">
        {/* Loading State */}
        {isLoading && (
          <div className="absolute inset-0 z-20 bg-[#0A101D]/80 backdrop-blur-sm flex items-center justify-center gap-3 text-secondary text-xs">
            <RefreshCw className="w-5 h-5 text-[var(--brand-accent)] animate-spin" />
            <span>Loading genuine decentralized market data...</span>
          </div>
        )}

        {/* Error State */}
        {error && !isLoading && (
          <div className="absolute inset-0 z-20 bg-[#0A101D]/90 flex flex-col items-center justify-center p-6 text-center space-y-3">
            <AlertCircle className="w-8 h-8 text-rose-400" />
            <div className="text-sm font-bold text-white">Market Feed Temporarily Unavailable</div>
            <p className="text-xs text-secondary max-w-md">{error}</p>
            <button
              onClick={fetchMarketData}
              className="px-4 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-white font-bold text-xs hover:border-[var(--brand-accent)] transition-all"
            >
              Retry Connection
            </button>
          </div>
        )}

        {/* LIORA Pre-Launch State Notice */}
        {asset.isPreLaunch && (
          <div className="p-8 sm:p-12 flex flex-col items-center justify-center text-center space-y-5">
            <div className="w-16 h-16 rounded-3xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-2xl shadow-xl">
              ✨
            </div>
            <div className="space-y-2 max-w-lg">
              <h3 className="text-xl font-extrabold text-white">LIORA Market Trading Status: Pre-Launch</h3>
              <p className="text-xs text-secondary leading-relaxed">
                Independent open-market secondary order books and DEX candlestick trading for LIORA are currently staged pending official liquidity pool deployment.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-amber-500/20 max-w-md text-left space-y-2 text-xs">
              <div className="flex items-center justify-between text-white font-semibold">
                <span>Approved Benchmark Reference:</span>
                <span className="font-mono text-amber-300 font-bold">₹0.2000 INR</span>
              </div>
              <div className="flex items-center justify-between text-secondary">
                <span>Equivalent USD Reference:</span>
                <span className="font-mono text-slate-300 font-semibold">$0.00236 USD</span>
              </div>
              <div className="flex items-center justify-between text-secondary">
                <span>Liquidity Staging:</span>
                <span className="text-emerald-400 font-medium">BNB Smart Chain (BEP-20)</span>
              </div>
            </div>

            <div className="text-[11px] text-slate-400 max-w-md">
              To participate in the primary pre-launch offering before public exchange listing, use the <strong>Buy LIORA</strong> option below.
            </div>
          </div>
        )}

        {/* Genuine Interactive Line Chart (BNB, BTC, ETH) */}
        {!asset.isPreLaunch && priceHistory.length > 1 && (
          <div className="relative w-full h-[340px] sm:h-[380px] p-2 select-none">
            <svg
              ref={chartSvgRef}
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className="w-full h-full overflow-visible"
              onMouseMove={handleMouseMove}
              onMouseLeave={handleMouseLeave}
            >
              <defs>
                <linearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={strokeColor} stopOpacity="0.35" />
                  <stop offset="60%" stopColor={strokeColor} stopOpacity="0.08" />
                  <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
                </linearGradient>
              </defs>

              {/* Horizontal Price Gridlines */}
              {[0, 1, 2, 3, 4].map((step) => {
                const y = padding.top + (step / 4) * (svgHeight - padding.top - padding.bottom);
                const priceAtY = maxPrice - (step / 4) * (maxPrice - minPrice);
                return (
                  <g key={step}>
                    <line
                      x1={padding.left}
                      y1={y}
                      x2={svgWidth - padding.right}
                      y2={y}
                      stroke="rgba(255, 255, 255, 0.05)"
                      strokeDasharray="4 4"
                    />
                    <text
                      x={svgWidth - padding.right + 8}
                      y={y + 4}
                      fill="rgba(148, 163, 184, 0.7)"
                      fontSize="10"
                      fontFamily="monospace"
                    >
                      {formatPrice(priceAtY)}
                    </text>
                  </g>
                );
              })}

              {/* Area Gradient Fill */}
              {areaData && <path d={areaData} fill="url(#chartGradient)" />}

              {/* Smooth Price Curve Line */}
              {pathData && (
                <path
                  d={pathData}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {/* Time axis ticks (5 points) */}
              {[0, 1, 2, 3, 4].map((step) => {
                const idx = Math.floor((step / 4) * (priceHistory.length - 1));
                const pt = priceHistory[idx];
                if (!pt || !xCoords[idx]) return null;
                return (
                  <text
                    key={step}
                    x={xCoords[idx].x}
                    y={svgHeight - 10}
                    fill="rgba(148, 163, 184, 0.6)"
                    fontSize="10"
                    textAnchor="middle"
                  >
                    {formatTime(pt.time)}
                  </text>
                );
              })}

              {/* Interactive Crosshair & Hover Tooltip Marker */}
              {hoveredPoint && (
                <g>
                  {/* Vertical Crosshair Line */}
                  <line
                    x1={hoveredPoint.x}
                    y1={padding.top}
                    x2={hoveredPoint.x}
                    y2={svgHeight - padding.bottom}
                    stroke="rgba(255, 255, 255, 0.3)"
                    strokeWidth="1.5"
                    strokeDasharray="3 3"
                  />

                  {/* Circle on Price Line */}
                  <circle
                    cx={hoveredPoint.x}
                    cy={hoveredPoint.y}
                    r="5"
                    fill={strokeColor}
                    stroke="#FFFFFF"
                    strokeWidth="2"
                    className="drop-shadow-lg"
                  />
                </g>
              )}
            </svg>

            {/* Floating Tooltip Box */}
            {hoveredPoint && (
              <div
                className="absolute pointer-events-none z-30 p-2.5 rounded-xl bg-slate-900/95 border border-slate-700 shadow-2xl text-xs space-y-1 transform -translate-x-1/2 -translate-y-full"
                style={{
                  left: `${(hoveredPoint.x / svgWidth) * 100}%`,
                  top: `${Math.max(10, (hoveredPoint.y / svgHeight) * 100 - 4)}%`,
                }}
              >
                <div className="font-extrabold text-white font-mono text-sm">
                  {formatPrice(hoveredPoint.pt.price)}
                </div>
                <div className="text-[10px] text-slate-400 whitespace-nowrap">
                  {new Date(hoveredPoint.pt.time).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 3. Footer Summary & Disclosures */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-secondary pt-2">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <span>Feed: <strong>Binance Public Market Gateway</strong> (Real-Time Order Flow)</span>
        </div>
        <div className="text-[11px] text-slate-400">
          Last updated: {ticker ? ticker.updatedAt.toLocaleTimeString() : '---'} • Auto-refreshes every 30s
        </div>
      </div>
    </div>
  );
}
