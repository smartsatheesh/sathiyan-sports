"use client";

import React, { useEffect, useRef, useState } from "react";
import styles from "./HeroVideo.module.css";

/** The club's logo film — the first "play" on the hero stage, before the three 3D scenes. */
export const CLUB_FILM = { src: "/videos/club-intro.mp4", poster: "/videos/club-intro.jpg" };

/** No picture for this long (a slow network): move on to the next scene. */
const STALL_MS = 8000;
/** A phone that refuses to autoplay (low power mode) shows the still logo this long instead. */
const STILL_MS = 4000;

// The film's <video>, so that the sound button — which sits in the caption row, outside the
// stage — can act on it inside the tap itself: browsers only allow sound that a tap starts.
const film = { el: null as HTMLVideoElement | null };

/**
 * Call from a tap. Sound on restarts the film so that all of it is heard; sound off mutes it
 * (and, for a visitor who asked for less motion, stops it). Resolves to whether sound is on —
 * a browser that refuses gets the silent film back.
 */
export async function setFilmSound(on: boolean, still = false): Promise<boolean> {
  const v = film.el;
  if (!v) return false;
  v.muted = !on;
  if (!on) {
    if (still) v.pause();
    return false;
  }
  try {
    v.currentTime = 0;
    await v.play();
    return true;
  } catch {
    v.muted = true;
    if (!still) v.play().catch(() => {});
    return false;
  }
}

interface HeroVideoProps {
  /** It is this scene's turn */
  active: boolean;
  /** The stage is on screen and the tab is in front */
  onScreen: boolean;
  /** Reduced motion: show the still logo; the film plays only when the visitor asks */
  still: boolean;
  /** Freeze at this many seconds (preview/debug via ?scene=&t=) */
  freezeAt?: number;
  /** Its turn is next: start downloading */
  warm: boolean;
  /** Sound is wanted: it is on by default and stays on until the visitor mutes it */
  wantSound: boolean;
  /** Sound is really on. A browser refuses it until the visitor has tapped or clicked the page. */
  sound: boolean;
  onSoundChange: (on: boolean) => void;
  /** The film (or its still logo) is on the stage */
  onShowing?: (showing: boolean) => void;
  onFinished: () => void;
}

export default function HeroVideo({ active, onScreen, still, freezeAt, warm, wantSound, sound, onSoundChange, onShowing, onFinished }: HeroVideoProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const progressAt = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [refused, setRefused] = useState(false);
  const frozen = freezeAt !== undefined;
  // It should be playing right now (read later, from timers and taps)
  const shouldPlay = useRef(false);
  shouldPlay.current = active && onScreen && !still && !frozen;

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.muted = true;
    film.el = v;
    return () => {
      v.pause();
      film.el = null;
    };
  }, []);

  // Start downloading one scene early, so the film begins without a gap (not on a data saver)
  useEffect(() => {
    const v = ref.current;
    if (!v || !warm || active || v.preload === "auto" || (navigator as any).connection?.saveData) return;
    v.preload = "auto";
    v.load();
  }, [warm, active]);

  // Its turn: from the top. Leaving the scene stops it.
  useEffect(() => {
    const v = ref.current;
    if (!v || !active) return;
    setRefused(false);
    if (v.error) v.load();
    if (!frozen) v.currentTime = 0;
    return () => {
      v.pause();
      if (still) onSoundChange(false);
    };
  }, [active, frozen, still, onSoundChange]);

  // Play while it is this scene's turn and the stage is on screen
  useEffect(() => {
    const v = ref.current;
    if (!v || !active) return;
    if (freezeAt !== undefined) {
      v.pause();
      const seek = () => {
        v.currentTime = Math.max(0, Math.min(freezeAt, (v.duration || freezeAt) - 0.05));
      };
      if (v.readyState >= 1) seek();
      else {
        v.addEventListener("loadedmetadata", seek, { once: true });
        v.preload = "auto";
        v.load();
      }
      return () => v.removeEventListener("loadedmetadata", seek);
    }
    if (!onScreen) {
      v.pause();
      if (still) onSoundChange(false);
      return;
    }
    if (still) return; // only the visitor starts it
    // With sound, unless the visitor muted it. A browser that has not yet seen the visitor tap
    // or click this page refuses: then it plays silent, and their first tap switches it on.
    const withSound = wantSound;
    let stale = false; // this attempt was overtaken (scene left, scrolled away, sound toggled)
    v.muted = !withSound;
    const notAllowed = (e: any) => e?.name === "NotAllowedError";
    v.play()
      .then(() => !stale && onSoundChange(!v.muted))
      .catch((e) => {
        if (stale || !notAllowed(e)) return; // e.g. paused again before it began
        if (!withSound) return setRefused(true); // not even the silent film may start by itself
        v.muted = true;
        onSoundChange(false);
        v.play().catch((e2) => !stale && notAllowed(e2) && setRefused(true));
      });
    return () => {
      stale = true;
    };
  }, [active, onScreen, still, freezeAt, wantSound, onSoundChange]);

  // Playing silent only because the browser refused the sound: the visitor's first tap, click
  // or key press anywhere on the page switches it on. (The sound button does that itself, and
  // restarts the film; a link is taking the visitor away.)
  useEffect(() => {
    const v = ref.current;
    if (!v || !active || !onScreen || still || frozen || !wantSound || sound) return;
    let x = 0;
    let y = 0;
    const touchStart = (e: TouchEvent) => {
      x = e.touches[0]?.clientX ?? 0;
      y = e.touches[0]?.clientY ?? 0;
    };
    const backToSilent = () => {
      v.muted = true;
      onSoundChange(false);
      if (shouldPlay.current) v.play().catch(() => {});
    };
    const tapped = (e: Event) => {
      if ((e.target as Element | null)?.closest?.("[data-film-sound], a[href]")) return;
      if (e.type === "touchend") {
        const t = (e as TouchEvent).changedTouches[0];
        if (t && Math.hypot(t.clientX - x, t.clientY - y) > 12) return; // a scroll, not a tap
      }
      const activation = (navigator as any).userActivation;
      if (activation && !activation.isActive) return; // the browser does not count this one
      v.muted = false;
      if (v.paused) {
        v.play().then(() => onSoundChange(true)).catch(backToSilent);
        return;
      }
      onSoundChange(true);
      // A browser that still objects pauses the film instead: give the silent film back
      window.setTimeout(() => {
        if (shouldPlay.current && v.paused && !v.ended) backToSilent();
      }, 200);
    };
    document.addEventListener("touchstart", touchStart, { capture: true, passive: true });
    document.addEventListener("touchend", tapped, true);
    document.addEventListener("click", tapped, true);
    document.addEventListener("keydown", tapped, true);
    return () => {
      document.removeEventListener("touchstart", touchStart, true);
      document.removeEventListener("touchend", tapped, true);
      document.removeEventListener("click", tapped, true);
      document.removeEventListener("keydown", tapped, true);
    };
  }, [active, onScreen, still, frozen, wantSound, sound, onSoundChange]);

  // Nothing moving for too long: on to the next scene
  useEffect(() => {
    if (!active || !onScreen || still || frozen) return;
    progressAt.current = Date.now();
    const id = window.setInterval(() => {
      if (Date.now() - progressAt.current > (refused ? STILL_MS : STALL_MS)) onFinished();
    }, 500);
    return () => window.clearInterval(id);
  }, [active, onScreen, still, frozen, refused, onFinished]);

  const showStill = active && !frozen && !playing && (still || refused);

  // Tell the page while the film, its still logo or a frozen frame is on the stage
  const showing = active && (playing || showStill || frozen);
  useEffect(() => {
    onShowing?.(showing);
  }, [showing, onShowing]);
  useEffect(() => () => onShowing?.(false), [onShowing]);

  return (
    <div className={styles.layer} style={{ display: active ? undefined : "none" }}>
      <video
        ref={ref}
        className={styles.film}
        src={CLUB_FILM.src}
        preload="none"
        playsInline
        disablePictureInPicture
        onPlaying={() => {
          setPlaying(true);
          setRefused(false);
        }}
        onPause={() => setPlaying(false)}
        onTimeUpdate={() => {
          progressAt.current = Date.now();
        }}
        onEnded={() => {
          setPlaying(false);
          if (still) onSoundChange(false);
          else onFinished();
        }}
        onError={() => {
          if (active && !still && !frozen) onFinished();
        }}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {showStill && <img className={styles.film} src={CLUB_FILM.poster} alt="" />}
    </div>
  );
}
