"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import Link from "next/link";
import type { Entry } from "@/content/resume";
import { STORY } from "@/content/story";
import { cited, linkify, paragraphs } from "@/lib/cite";
import Orb, { type Mood } from "@/components/ask/Orb";
import "./ask/ask.css";

/**
 * The chat. On a phone it is the whole screen, beside a wide page it is its
 * right-hand side, and there the page behind goes to whatever it talks about.
 *
 * A sphere is its face (see ask/Orb). Under every answer are the stops it is
 * about; Stop really aborts the request, a failure hands your question back,
 * and the stream is batched to one render per frame.
 */

type Turn = { role: "user" | "assistant"; content: string };

const FAILURES = [
  "That did not go through. Your question is back in the box.",
  "The connection dropped partway. Try again, or email him at skylerlchan@gmail.com.",
  "Still not working. Skip me and email him at skylerlchan@gmail.com.",
];

/** The stop of the front page that tells about an entry, if there is one. */
const stopOf = (e: Entry) => STORY.find((s) => (s.entry ?? s.id) === e.id);
/** The stops an answer is about. A source that has none is not linked. */
const stopsOf = (text: string) => cited(text).flatMap((e) => stopOf(e) ?? []);

/** A text that comes in lumps, let out a word at a time. */
function useWords(text: string, live: boolean, onWord: () => void) {
  const [n, setN] = useState(live ? 0 : Infinity);
  const words = useRef<string[]>([]);
  const said = useRef(onWord);
  useEffect(() => {
    words.current = text.match(/\S+\s*/g) ?? [];
    said.current = onWord;
  });
  useEffect(() => {
    if (!live || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let i = 0;
    const id = setInterval(() => {
      const left = words.current.length - i;
      if (left <= 0) return;
      i += Math.ceil(left / 45); // never far behind
      setN(i);
      said.current();
    }, 42);
    return () => clearInterval(id);
  }, [live]);
  const all = text.match(/\S+\s*/g) ?? [];
  return { shown: n >= all.length ? text : all.slice(0, n).join(""), done: n >= all.length };
}

function Answer({ text, live, busy, old, onWord, onDone, onSource }: { text: string; live: boolean; busy: boolean; old: boolean; onWord: () => void; onDone: (text: string) => void; onSource: () => void }) {
  // Only an answer that arrived while we watched is spoken; one that is there already is there.
  const [fresh] = useState(live);
  const { shown, done } = useWords(text, fresh, onWord);
  const over = done && !busy && !!text;
  const told = useRef(false);
  useEffect(() => {
    if (!over || !fresh || told.current) return;
    told.current = true;
    onDone(text);
  }, [over, fresh, onDone, text]);
  if (!shown)
    return (
      <p className="mind-a mind-wait" role="status">
        Thinking
      </p>
    );
  const sources = over ? stopsOf(text) : [];
  return (
    <div className={old ? "mind-a mind-old" : "mind-a"}>
      {paragraphs(shown).map((para, i) => (
        <p key={i}>
          {linkify(para).map((piece, j) =>
            piece.kind === "link" ? (
              <a key={j} href={piece.href} target={piece.href?.startsWith("http") ? "_blank" : undefined} rel="noreferrer">
                {piece.value}
              </a>
            ) : fresh ? (
              piece.value.split(/(?<=\s)/).map((w, k) => (
                <span key={`${j}.${k}`} data-w>
                  {w}
                </span>
              ))
            ) : (
              piece.value
            ),
          )}
        </p>
      ))}
      {sources.length > 0 && (
        <p className="mind-src">
          {sources.slice(0, 3).map((s) => (
            // On the front page the scene goes there by itself: the router must not scroll as well.
            <Link key={s.id} href={`/#${s.id}`} replace={location.pathname === "/"} scroll={location.pathname !== "/"} onClick={onSource}>
              {s.short}
            </Link>
          ))}
        </p>
      )}
    </div>
  );
}

export default function AskDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const fails = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const raf = useRef(0);
  /** Counts the questions, so that an answer still on its way after a reset is dropped. */
  const run = useRef(0);
  const buffer = useRef("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const talkRef = useRef<HTMLDivElement>(null);
  const mood = useRef<Mood>({ mode: "idle", kick: 0 });
  const boxRef = useRef<HTMLElement>(null);
  // Handed out by the server on the first turn and sent back after, so the
  // log keeps one conversation together. Reset starts a new one.
  const session = useRef<string | null>(null);

  // With a mouse the box is ready to type in. On a phone that would throw the
  // keyboard over the sphere before it is there, so there it waits for a tap.
  useEffect(() => {
    if (!open) return;
    boxRef.current?.focus({ preventScroll: true });
    if (window.matchMedia("(pointer: fine)").matches) setTimeout(() => inputRef.current?.focus(), 420);
  }, [open]);

  // iOS lays its keyboard over the page and slides everything up, the close
  // button with it. While it is up, the drawer is only as tall as what is left.
  useEffect(() => {
    const v = window.visualViewport;
    const el = boxRef.current;
    if (!open || !v || !el) return;
    const fit = () => {
      const up = document.documentElement.clientHeight - v.height * v.scale > 140; // two fingers that enlarge it are no keyboard
      el.toggleAttribute("data-tight", up);
      el.style.top = up ? `${v.offsetTop}px` : "";
      el.style.height = up ? `${v.height}px` : "";
      el.style.bottom = up ? "auto" : "";
    };
    v.addEventListener("resize", fit);
    v.addEventListener("scroll", fit);
    return () => {
      v.removeEventListener("resize", fit);
      v.removeEventListener("scroll", fit);
      el.style.top = el.style.height = el.style.bottom = "";
      el.removeAttribute("data-tight");
    };
  }, [open]);

  /** The newest words stay in sight, unless you have gone back up to read. */
  const follow = useCallback((anyway = false) => {
    const el = talkRef.current;
    if (el && (anyway || el.scrollHeight - el.scrollTop - el.clientHeight < 160)) el.scrollTop = el.scrollHeight;
  }, []);
  useEffect(() => follow(true), [turns.length, follow]);
  const onWord = useCallback(() => {
    mood.current.mode = "speak";
    mood.current.kick = Math.min(1, mood.current.kick + 0.34);
    requestAnimationFrame(() => follow());
  }, [follow]);
  const onDone = useCallback(
    (text: string) => {
      mood.current.mode = "idle";
      requestAnimationFrame(() => follow());
      // Beside the chat the page is in sight: it turns to what was just talked about, unless a hand is on it.
      const [first] = stopsOf(text);
      const trip = (window as unknown as { __dot?: { suggest(i: number): void } }).__dot;
      if (first && window.innerWidth >= 760) trip?.suggest(STORY.indexOf(first));
    },
    [follow],
  );

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  function stop() {
    abort.current?.abort();
    abort.current = null;
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      ask(draft);
    }
  }

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    dispatchEvent(new CustomEvent("dot-ask", { detail: q }));
    let said = "";
    setDraft("");
    setBusy(true);
    mood.current = { mode: "think", kick: 1 };
    const next: Turn[] = [...turns, { role: "user", content: q }];
    const mine = ++run.current;
    const say = (content: string) => {
      said = content;
      if (mine === run.current) setTurns([...next, { role: "assistant", content }]);
    };
    say("");

    const ctrl = new AbortController();
    abort.current = ctrl;
    buffer.current = "";

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next, session: session.current }),
        signal: ctrl.signal,
      });
      session.current = res.headers.get("x-ask-session") ?? session.current;
      if (!res.ok || !res.body) {
        // The site's own refusals are written for a reader. A crash page from the host is not.
        const own = res.status < 500 || res.status === 503;
        const why = (own && (await res.text().catch(() => ""))) || FAILURES[fails.current++ % FAILURES.length];
        say(why);
        setDraft(q);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer.current += decoder.decode(value, { stream: true });
        if (!raf.current) {
          raf.current = requestAnimationFrame(() => {
            raf.current = 0;
            say(buffer.current);
          });
        }
      }
      cancelAnimationFrame(raf.current);
      raf.current = 0;
      // A stream that closed with nothing in it must still say something.
      const finalText = buffer.current.trim() ? buffer.current : "I would rather not answer that one. Ask me about his work?";
      say(finalText);
      fails.current = 0;
    } catch (err) {
      cancelAnimationFrame(raf.current);
      raf.current = 0;
      if ((err as Error)?.name === "AbortError") {
        say(buffer.current);
      } else {
        say(FAILURES[fails.current++ % FAILURES.length]);
        setDraft(q);
      }
    } finally {
      abort.current = null;
      setBusy(false);
      dispatchEvent(new CustomEvent("dot-answer", { detail: [q, said] }));
      if (window.matchMedia("(pointer: fine)").matches) inputRef.current?.focus(); // on a phone the keyboard would cover the answer
    }
  }

  /** On a phone the drawer covers the page, so following a source has to put it away. */
  const reveal = () => {
    if (window.innerWidth < 760) onClose();
  };

  const started = turns.length > 0;

  return (
    <aside ref={boxRef} tabIndex={-1} className="drawer mind" data-open={open} data-talk={started} aria-hidden={!open} inert={!open} aria-label="Ask about Skyler">
      <div className="mind-top">
        {started ? (
          <button
            type="button"
            onClick={() => {
              run.current++;
              stop();
              setTurns([]);
              session.current = null;
              mood.current = { mode: "idle", kick: 1 };
            }}
          >
            Start over
          </button>
        ) : (
          <span />
        )}
        <button type="button" onClick={onClose} aria-label="Close">
          <svg aria-hidden viewBox="0 0 14 14">
            <path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <div className="mind-head">
        <Orb mood={mood} on={open} />
      </div>

      {!started ? (
        <div className="mind-hello">
          <h2>Ask me about Skyler</h2>
        </div>
      ) : (
        <div ref={talkRef} tabIndex={0} role="region" aria-label="The conversation" className="mind-talk">
          {turns.map((t, i) =>
            t.role === "user" ? (
              <p key={i} className="mind-q">
                {t.content}
              </p>
            ) : (
              <Answer key={i} text={t.content} live={busy && i === turns.length - 1} busy={busy && i === turns.length - 1} old={i < turns.length - 1} onWord={onWord} onDone={onDone} onSource={reveal} />
            ),
          )}
        </div>
      )}
      {/* Read out once, whole, instead of word by word. */}
      <p className="mind-sr" aria-live="polite">
        {!busy && turns.at(-1)?.role === "assistant" ? turns.at(-1)!.content : ""}
      </p>

      <form
        className="mind-form"
        onSubmit={(e) => {
          e.preventDefault();
          ask(draft);
        }}
      >
        <textarea
          ref={inputRef}
          rows={1}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            mood.current.kick = Math.min(1, mood.current.kick + 0.45);
          }}
          onKeyDown={onKeyDown}
          placeholder={started ? "Ask more" : "Ask anything"}
          aria-label="Ask about Skyler"
        />
        {busy ? (
          <button type="button" onClick={stop} aria-label="Stop">
            <i aria-hidden />
          </button>
        ) : (
          <button type="submit" disabled={!draft.trim()} aria-label="Ask">
            <svg aria-hidden viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" />
            </svg>
          </button>
        )}
      </form>
    </aside>
  );
}
