"use client";

import React, { useEffect, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import {
  BadmintonScene,
  BADMINTON_DURATION,
  CricketScene,
  CRICKET_DURATION,
  FootballScene,
  FOOTBALL_DURATION,
  heroInput,
  SceneProps,
} from "./Scenes";
import HeroVideo from "./HeroVideo";

/** A "play" on the hero stage: a 3D scene, or the club's logo film (`film`, see HeroVideo). */
interface HeroEntry {
  key: string;
  caption: string;
  /** Seconds a 3D scene runs before the next one. The film ends on its own. */
  duration: number;
  Scene?: React.ComponentType<SceneProps>;
  film?: boolean;
}

export const HERO_SCENES: readonly HeroEntry[] = [
  // The page opens on the club's film, then the three plays; the rotation comes back to it.
  { key: "club", caption: "Sathiyan ⚡", film: true, duration: 11 },
  { key: "football", caption: "SIUUU! ⚽", Scene: FootballScene, duration: FOOTBALL_DURATION },
  { key: "badminton", caption: "Jump smash! 🏸", Scene: BadmintonScene, duration: BADMINTON_DURATION },
  { key: "cricket", caption: "That's a SIX! 🏏", Scene: CricketScene, duration: CRICKET_DURATION },
];
const FILM_INDEX = HERO_SCENES.findIndex((s) => s.film);
/** Where a visitor who asked their device for less motion starts: a 3D scene's still frame,
    as the film would only be a still logo. */
export const FIRST_3D_INDEX = Math.max(0, HERO_SCENES.findIndex((s) => s.Scene));

interface HeroSceneProps {
  index: number;
  onFinished: () => void;
  still: boolean;
  freezeAt?: number;
  /** The film's sound is wanted — it is, unless the visitor muted it (button in the caption row) */
  filmWantSound: boolean;
  /** The film's sound is really on (a browser allows it only once the visitor has tapped the page) */
  filmSound: boolean;
  onFilmSoundChange: (on: boolean) => void;
  /** The film (or its still) is on the stage: the page moves its headline out of the way */
  onFilmShowing: (showing: boolean) => void;
}

// Renders the active scene; pauses it when off-screen or the tab is hidden.
export default function HeroScene({ index, onFinished, still, freezeAt, filmWantSound, filmSound, onFilmSoundChange, onFilmShowing }: HeroSceneProps) {
  const wrapper = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  const [pageVisible, setPageVisible] = useState(true);
  const scene = HERO_SCENES[index];

  useEffect(() => {
    const el = wrapper.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.05 });
    io.observe(el);
    const onVis = () => setPageVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVis);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const running = visible && pageVisible && !still && freezeAt === undefined;

  // Feed scroll and pointer into the camera (look-around + scroll dolly)
  useEffect(() => {
    if (!running) return;
    const onScroll = () => {
      const h = wrapper.current?.offsetHeight || window.innerHeight;
      heroInput.scroll = Math.min(1, Math.max(0, window.scrollY / h));
    };
    const onPointer = (e: PointerEvent) => {
      heroInput.px = (e.clientX / window.innerWidth) * 2 - 1;
      heroInput.py = -((e.clientY / window.innerHeight) * 2 - 1);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pointermove", onPointer, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointermove", onPointer);
    };
  }, [running]);

  // Advance to the next scene when this one ends (only while actually playing).
  // The film tells us itself when it has ended.
  useEffect(() => {
    if (!running || scene.film) return;
    const id = window.setTimeout(onFinished, scene.duration * 1000);
    return () => window.clearTimeout(id);
  }, [running, index, scene.duration, scene.film, onFinished]);

  const { Scene } = scene;
  return (
    // The film goes above the page's dark fade (so its club name is not dimmed), still under the headline
    <div ref={wrapper} style={{ position: "absolute", inset: 0, zIndex: scene.film ? 1 : undefined }} aria-hidden="true">
      {Scene && (
        <Canvas
          key={`${scene.key}-${running ? "run" : "pause"}`}
          frameloop={running || freezeAt !== undefined ? "always" : "demand"}
          dpr={[1, 1.75]}
          camera={{ fov: 45, near: 0.1, far: 60, position: [0, 1.7, 5.5] }}
          gl={{ antialias: true, powerPreference: "high-performance" }}
        >
          <Scene still={still} freezeAt={freezeAt} />
        </Canvas>
      )}
      {FILM_INDEX >= 0 && (
        <HeroVideo
          active={Boolean(scene.film)}
          onScreen={visible && pageVisible}
          still={still}
          freezeAt={freezeAt}
          warm={(index + 1) % HERO_SCENES.length === FILM_INDEX}
          wantSound={filmWantSound}
          sound={filmSound}
          onSoundChange={onFilmSoundChange}
          onShowing={onFilmShowing}
          onFinished={onFinished}
        />
      )}
    </div>
  );
}
