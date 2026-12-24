"use client";

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import Link from "next/link";
import { SAMPLE_QUESTIONS } from "@/content/starters";
import { STORY } from "@/content/story";
import { cited, linkify, paragraphs } from "@/lib/cite";
import Thinking from "@/components/Thinking";

/**
 * The model, in a drawer on the right.
 *
 * Everything the research asked for is still here, just moved off the front
 * page: sources under every answer with the entry's own number, a real Stop
 * that aborts the request server side, failures that hand your question back,
 * and a stream batched to one render per frame.
 */

type Turn = { role: "user" | "assistant"; content: string };

const FAILURES = [
  "That did not go through. Your question is back in the box.",
  "The connection dropped partway. Try again, or email him at skylerlchan@gmail.com.",
  "Still not working. Skip me and email him at skylerlchan@gmail.com.",
];

/** What the front page shows. A source that is not there is named, not linked. */
const ON_PAGE = new Set(STORY.map((s) => s.id));

function Answer({ text, live, onSource }: { text: string; live: boolean; onSource: () => void }) {
  const sources = cited(text);
  return (
    <div className="py-4">
      <div aria-live={live ? "polite" : undefined} className="text-[0.9375rem] leading-relaxed text-[var(--dim)]">
        {text ? (
          paragraphs(text).map((para, i) => (
            <p key={i} className={i ? "mt-3" : ""}>
              {linkify(para).map((piece, j) =>
                piece.kind === "link" ? (
                  <a
                    key={j}
                    href={piece.href}
                    target={piece.href?.startsWith("http") ? "_blank" : undefined}
                    rel="noreferrer"
                    className="text-[var(--ink)] underline decoration-[var(--line)] underline-offset-4 hover:decoration-current"
                  >
                    {piece.value}
                  </a>
                ) : (
                  <span key={j}>{piece.value}</span>
                ),
              )}
            </p>
          ))
        ) : (
          <Thinking />
        )}
      </div>

      {sources.length > 0 && (
        <p className="label mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[0.625rem] text-[var(--faint)]">
          <span>Source</span>
          {sources.map((e) => {
            const name = `${e.title}${e.stat ? ` · ${e.stat.value}${e.stat.unit ? ` ${e.stat.unit}` : ""}` : ""}`;
            return ON_PAGE.has(e.id) ? (
              <Link
                key={e.id}
                href={`/#${e.id}`}
                onClick={onSource}
                className="text-[var(--dim)] underline decoration-[var(--line)] underline-offset-4 hover:text-[var(--accent)]"
              >
                {name}
              </Link>
            ) : (
              <span key={e.id} className="text-[var(--dim)]">
                {name}
              </span>
            );
          })}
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
  const endRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLElement>(null);
  // Handed out by the server on the first turn and sent back after, so the
  // log keeps one conversation together. Reset starts a new one.
  const session = useRef<string | null>(null);

  // With a mouse the box is ready to type in. On a phone that would throw the
  // keyboard over the questions before they were read, so there it waits for a tap.
  useEffect(() => {
    if (open && window.matchMedia("(pointer: fine)").matches) setTimeout(() => inputRef.current?.focus(), 420);
  }, [open]);

  // iOS lays its keyboard over the page and slides everything up, the close
  // button with it. While it is up, the drawer is only as tall as what is left.
  useEffect(() => {
    const v = window.visualViewport;
    const el = boxRef.current;
    if (!open || !v || !el) return;
    const fit = () => {
      const up = document.documentElement.clientHeight - v.height > 140;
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
    };
  }, [open]);

  useEffect(() => {
    if (turns.length) endRef.current?.scrollIntoView({ block: "end" });
  }, [turns]);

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
    setDraft("");
    setBusy(true);
    const next: Turn[] = [...turns, { role: "user", content: q }];
    const mine = ++run.current;
    const say = (content: string) => {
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
      if (window.matchMedia("(pointer: fine)").matches) inputRef.current?.focus(); // on a phone the keyboard would cover the answer
    }
  }

  /** On a phone the drawer covers the page, so following a source has to put it away. */
  const reveal = () => {
    if (window.innerWidth < 760) onClose();
  };

  const started = turns.length > 0;

  // A thumb on the open drawer must never scroll the page behind it: only the
  // messages pan, and they are always a pixel taller than their box so that
  // iOS keeps the gesture there.
  return (
    <aside ref={boxRef} className="drawer touch-none" data-open={open} aria-hidden={!open} inert={!open} aria-label="Ask about Skyler">
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-[var(--line)] px-5">
        <span className="label text-[var(--ink)]">Ask Skyler</span>
        <span className="label ml-auto flex items-center gap-3 text-[var(--faint)]">
          {started && (
            <button
              type="button"
              onClick={() => {
                run.current++;
                stop();
                setTurns([]);
                session.current = null;
              }}
              className="py-3 transition-colors hover:text-[var(--ink)]"
            >
              Reset
            </button>
          )}
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-3 grid h-11 w-11 place-items-center text-[var(--ink)]">
            <svg aria-hidden viewBox="0 0 14 14" className="h-3.5 w-3.5">
              <path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </span>
      </div>

      <div tabIndex={-1} className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-5 [scrollbar-width:none]">
        {!started ? (
          <div className="flex min-h-[calc(100%+1px)] flex-col justify-end pb-4">
            <h2 className="display text-[1.75rem]">Hey, ask away.</h2>
            <ul className="mt-5 space-y-2.5">
              {SAMPLE_QUESTIONS.map((q) => (
                <li key={q}>
                  <button
                    type="button"
                    onClick={() => ask(q)}
                    className="group flex w-full items-baseline gap-2 text-left text-[0.9375rem] text-[var(--dim)] transition-colors hover:text-[var(--ink)]"
                  >
                    <span aria-hidden className="text-[var(--faint)] transition-colors group-hover:text-[var(--accent)]">
                      ↳
                    </span>
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="min-h-[calc(100%+1px)] py-4">
            {turns.map((t, i) =>
              t.role === "user" ? (
                <div key={i} className="flex justify-end py-2">
                  <p className="max-w-[88%] rounded-[1rem] rounded-br-sm bg-[var(--said)] px-3.5 py-2 text-[0.9375rem] leading-snug">
                    {t.content}
                  </p>
                </div>
              ) : (
                <Answer key={i} text={t.content} live={busy && i === turns.length - 1} onSource={reveal} />
              ),
            )}
            <div ref={endRef} />
          </div>
        )}
      </div>

      <div className="shrink-0 px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(draft);
          }}
          className="field flex items-end gap-2 py-2 pl-3.5 pr-2"
        >
          <textarea
            ref={inputRef}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Ask about Skyler..."
            aria-label="Ask about Skyler"
            // 16px on a phone: anything smaller and iOS zooms the page to it.
            className="min-w-0 flex-1 resize-none bg-transparent py-1 text-base leading-snug outline-none placeholder:text-[var(--faint)] md:text-[0.9375rem]"
          />
          {busy ? (
            <button type="button" onClick={stop} aria-label="Stop" className="send">
              <span aria-hidden className="block h-2 w-2 rounded-[1px] bg-current" />
            </button>
          ) : (
            <button type="submit" disabled={!draft.trim()} aria-label="Ask" className="send">
              <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" />
              </svg>
            </button>
          )}
        </form>
      </div>
    </aside>
  );
}
