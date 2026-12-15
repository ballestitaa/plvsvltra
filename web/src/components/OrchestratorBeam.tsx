import { motion } from "framer-motion";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import type { AgentId } from "../types";
import { ClaudeLogo, GeminiLogo } from "./BrandLogos";
import { Logo } from "./Logo";

/** Haz animado entre dos nodos (inspirado en magicui "Animated Beam"). */
function Beam({
  containerRef,
  fromRef,
  toRef,
  reverse,
  gradientFrom,
  gradientTo,
  active,
}: {
  containerRef: RefObject<HTMLDivElement>;
  fromRef: RefObject<HTMLDivElement>;
  toRef: RefObject<HTMLDivElement>;
  reverse: boolean;
  gradientFrom: string;
  gradientTo: string;
  active: boolean;
}) {
  const gid = useId();
  const [d, setD] = useState("");
  const [box, setBox] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const update = () => {
      const c = containerRef.current;
      const a = fromRef.current;
      const b = toRef.current;
      if (!c || !a || !b) return;
      const cr = c.getBoundingClientRect();
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      const sx = ar.left - cr.left + ar.width / 2;
      const sy = ar.top - cr.top + ar.height / 2;
      const ex = br.left - cr.left + br.width / 2;
      const ey = br.top - cr.top + br.height / 2;
      setBox({ w: cr.width, h: cr.height });
      setD(`M ${sx},${sy} Q ${(sx + ex) / 2},${sy} ${ex},${ey}`);
    };
    const ro = new ResizeObserver(update);
    if (containerRef.current) ro.observe(containerRef.current);
    update();
    return () => ro.disconnect();
  }, [containerRef, fromRef, toRef]);

  const [x1, x2] = reverse ? [["90%", "-10%"], ["100%", "0%"]] : [["10%", "110%"], ["0%", "100%"]];

  return (
    <svg
      width={box.w}
      height={box.h}
      viewBox={`0 0 ${box.w} ${box.h}`}
      fill="none"
      aria-hidden="true"
      className="pointer-events-none absolute left-0 top-0 overflow-visible transition-opacity duration-500"
      style={{ opacity: active ? 1 : 0.35 }}
    >
      <path d={d} stroke="currentColor" className="text-zinc-600" strokeWidth={2} strokeOpacity={0.25} strokeLinecap="round" />
      <path d={d} stroke={`url(#${gid})`} strokeWidth={2.2} strokeLinecap="round" />
      <defs>
        <motion.linearGradient
          id={gid}
          gradientUnits="userSpaceOnUse"
          initial={{ x1: "0%", x2: "0%", y1: "0%", y2: "0%" }}
          animate={{ x1, x2, y1: ["0%", "0%"], y2: ["0%", "0%"] }}
          transition={{ duration: 2.4, ease: [0.16, 1, 0.3, 1], repeat: Infinity, repeatDelay: 0.2 }}
        >
          <stop stopColor={gradientFrom} stopOpacity="0" />
          <stop stopColor={gradientFrom} />
          <stop offset="60%" stopColor={gradientTo} />
          <stop offset="100%" stopColor={gradientTo} stopOpacity="0" />
        </motion.linearGradient>
      </defs>
    </svg>
  );
}

function Node({
  nodeRef,
  children,
  active,
  glow,
}: {
  nodeRef: RefObject<HTMLDivElement>;
  children: ReactNode;
  active: boolean;
  glow: string;
}) {
  return (
    <div
      ref={nodeRef}
      className="relative z-10 flex h-12 w-12 items-center justify-center rounded-xl border border-line-strong bg-panel transition-shadow duration-500"
      style={{ boxShadow: active ? `0 0 22px ${glow}` : "none" }}
    >
      {children}
    </div>
  );
}

/** Pantalla de orquestación: Claude ↔ PlvsVltra ↔ Gemini con haces animados. */
export function OrchestratorBeam({ activeAgent }: { activeAgent: AgentId | null }) {
  const container = useRef<HTMLDivElement>(null);
  const claude = useRef<HTMLDivElement>(null);
  const center = useRef<HTMLDivElement>(null);
  const gemini = useRef<HTMLDivElement>(null);

  return (
    <div className="pointer-events-none flex flex-col items-center gap-2 rounded-2xl border border-line bg-panel/80 px-6 py-4 backdrop-blur">
      <div ref={container} className="relative flex w-[300px] items-center justify-between">
        <Beam
          containerRef={container}
          fromRef={claude}
          toRef={center}
          reverse={false}
          gradientFrom="#D97757"
          gradientTo="#9B72CB"
          active={activeAgent === "claude"}
        />
        <Beam
          containerRef={container}
          fromRef={gemini}
          toRef={center}
          reverse
          gradientFrom="#4285F4"
          gradientTo="#9B72CB"
          active={activeAgent === "agy"}
        />
        <Node nodeRef={claude} active={activeAgent === "claude"} glow="rgba(217,119,87,0.45)">
          <ClaudeLogo size={24} />
        </Node>
        <Node nodeRef={center} active glow="rgba(155,114,203,0.4)">
          <Logo size={30} />
        </Node>
        <Node nodeRef={gemini} active={activeAgent === "agy"} glow="rgba(66,133,244,0.45)">
          <GeminiLogo size={24} />
        </Node>
      </div>
      <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-500">
        {activeAgent === "claude" ? "Claude trabajando" : activeAgent === "agy" ? "Gemini trabajando" : "Router evaluando"}
      </span>
    </div>
  );
}
