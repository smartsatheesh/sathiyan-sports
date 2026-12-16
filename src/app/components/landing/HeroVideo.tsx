"use client";

import React, { useEffect, useRef, useState } from "react";
import styles from "./HeroVideo.module.css";

/** The club's logo film — the fourth "play" on the hero stage, after the three 3D scenes. */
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
  /** The visitor asked for sound */
  sound: boolean;
  onSoundChange: (on: boolean) => void;
  onFinished: () => void;
}

export default function HeroVideo({ active, onScreen, still, freezeAt, warm, sound, onSoundChange, onFinished }: HeroVideoProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const progressAt = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [refused, setRefused] = useState(false);
  const frozen = freezeAt !== undefined;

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
    v.muted = !sound;
    const notAllowed = (e: any) => e?.name === "NotAllowedError";
    v.play().catch((e) => {
      if (!notAllowed(e)) return; // e.g. paused again before it began
      if (v.muted) return setRefused(true);
      // Sound without a tap was refused: play it silent and put the button back to "Tap for sound"
      v.muted = true;
      onSoundChange(false);
      v.play().catch((e2) => notAllowed(e2) && setRefused(true));
    });
  }, [active, onScreen, still, freezeAt, sound, onSoundChange]);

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
