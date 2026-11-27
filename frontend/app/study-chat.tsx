"use client";

import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

type Mode = "explain" | "quiz";

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  mode: Mode;
  courseCode: string;
  error?: string;
  streaming?: boolean;
};

const MAX_PROMPT = 4000;
const MAX_COURSE = 20;

const SUGGESTIONS: Record<Mode, string[]> = {
  explain: [
    "Explain Big-O notation with examples",
    "What is the difference between mitosis and meiosis?",
    "How does a p-n junction diode work?",
  ],
  quiz: [
    "Recursion and the call stack",
    "Newton's laws of motion",
    "Supply and demand elasticity",
  ],
};

function uid() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export default function StudyChat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [prompt, setPrompt] = useState("");
  const [courseCode, setCourseCode] = useState("GENERAL");
  const [mode, setMode] = useState<Mode>("explain");
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [prompt]);

  function updateAssistant(id: string, patch: (m: Message) => Partial<Message>) {
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch(m) } : m)));
  }

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || isStreaming) return;

    const course = courseCode.trim().toUpperCase() || "GENERAL";
    const userMsg: Message = { id: uid(), role: "user", content: trimmed, mode, courseCode: course };
    const assistantId = uid();
    const assistantMsg: Message = {
      id: assistantId,
      role: "assistant",
      content: "",
      mode,
      courseCode: course,
      streaming: true,
    };

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setPrompt("");
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: trimmed, course_code: course, mode }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => null);
        const detail = data?.detail;
        const message =
          typeof detail === "string"
            ? detail
            : Array.isArray(detail)
              ? detail.map((d: { msg?: string }) => d.msg).filter(Boolean).join("; ")
              : `Request failed (${res.status})`;
        throw new Error(message);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let done = false;

      while (!done) {
        const { value, done: readerDone } = await reader.read();
        if (readerDone) break;
        buffer += decoder.decode(value, { stream: true });

        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const event of events) {
          const line = event.split("\n").find((l) => l.startsWith("data:"));
          if (!line) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") {
            done = true;
            break;
          }
          const parsed = JSON.parse(data) as { token?: string; error?: string };
          if (parsed.error) throw new Error(parsed.error);
          if (parsed.token) {
            const token = parsed.token;
            updateAssistant(assistantId, (m) => ({ content: m.content + token }));
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        updateAssistant(assistantId, () => ({ error: (err as Error).message }));
      }
    } finally {
      updateAssistant(assistantId, () => ({ streaming: false }));
      setIsStreaming(false);
      abortRef.current = null;
      textareaRef.current?.focus();
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send(prompt);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(prompt);
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  function clearChat() {
    stop();
    setMessages([]);
  }

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="border-b border-black/10 dark:border-white/10">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white">
              AI
            </div>
            <div>
              <h1 className="text-sm font-semibold leading-tight">Study Assistant</h1>
              <p className="text-xs text-black/50 dark:text-white/50">Explain concepts or practise with quizzes</p>
            </div>
          </div>
          {messages.length > 0 && (
            <button
              onClick={clearChat}
              className="rounded-md px-3 py-1.5 text-xs font-medium text-black/60 hover:bg-black/5 dark:text-white/60 dark:hover:bg-white/10"
            >
              New chat
            </button>
          )}
        </div>
      </header>

      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-4 py-6">
          {messages.length === 0 ? (
            <div className="flex flex-col items-center pt-12 text-center sm:pt-20">
              <h2 className="text-2xl font-semibold tracking-tight">What are you studying today?</h2>
              <p className="mt-2 max-w-md text-sm text-black/60 dark:text-white/60">
                Set your course code, pick a mode, and ask anything.
                {mode === "quiz" ? " Enter a topic to get three exam-style questions." : ""}
              </p>
              <div className="mt-8 grid w-full gap-2 sm:grid-cols-3">
                {SUGGESTIONS[mode].map((s) => (
                  <button
                    key={s}
                    onClick={() => send(s)}
                    className="rounded-xl border border-black/10 p-3 text-left text-sm hover:border-indigo-500/50 hover:bg-indigo-500/5 dark:border-white/10"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <ul className="space-y-6">
              {messages.map((m) => (
                <li key={m.id} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
                  {m.role === "user" ? (
                    <div className="max-w-[85%]">
                      <div className="mb-1 flex justify-end gap-1.5 text-[11px] text-black/50 dark:text-white/50">
                        <span className="rounded bg-black/5 px-1.5 py-0.5 font-mono dark:bg-white/10">{m.courseCode}</span>
                        <span className="rounded bg-black/5 px-1.5 py-0.5 capitalize dark:bg-white/10">{m.mode}</span>
                      </div>
                      <div className="whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-indigo-600 px-4 py-2.5 text-sm text-white">
                        {m.content}
                      </div>
                    </div>
                  ) : (
                    <div className="w-full">
                      {m.content && (
                        <div className="prose-study text-sm leading-relaxed">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                        </div>
                      )}
                      {m.streaming && !m.content && !m.error && (
                        <div className="flex gap-1 py-2">
                          <span className="h-2 w-2 animate-bounce rounded-full bg-black/40 dark:bg-white/40 [animation-delay:-0.3s]" />
                          <span className="h-2 w-2 animate-bounce rounded-full bg-black/40 dark:bg-white/40 [animation-delay:-0.15s]" />
                          <span className="h-2 w-2 animate-bounce rounded-full bg-black/40 dark:bg-white/40" />
                        </div>
                      )}
                      {m.error && (
                        <div className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
                          {m.error}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="border-t border-black/10 dark:border-white/10">
        <form onSubmit={onSubmit} className="mx-auto max-w-3xl px-4 py-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-black/60 dark:text-white/60">
              Course
              <input
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value.toUpperCase())}
                maxLength={MAX_COURSE}
                placeholder="CSC 201"
                className="w-28 rounded-md border border-black/15 bg-transparent px-2 py-1 font-mono text-xs uppercase text-foreground outline-none focus:border-indigo-500 dark:border-white/15"
              />
            </label>
            <div className="flex rounded-md border border-black/15 p-0.5 dark:border-white/15">
              {(["explain", "quiz"] as Mode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`rounded px-3 py-1 text-xs font-medium capitalize transition-colors ${
                    mode === m
                      ? "bg-indigo-600 text-white"
                      : "text-black/60 hover:text-foreground dark:text-white/60"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-end gap-2 rounded-2xl border border-black/15 p-2 focus-within:border-indigo-500 dark:border-white/15">
            <textarea
              ref={textareaRef}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={onKeyDown}
              maxLength={MAX_PROMPT}
              rows={1}
              placeholder={mode === "explain" ? "Ask about a concept..." : "Enter a topic to be quizzed on..."}
              className="flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-black/40 dark:placeholder:text-white/40"
            />
            {isStreaming ? (
              <button
                type="button"
                onClick={stop}
                className="rounded-xl bg-black/80 px-4 py-2 text-sm font-medium text-white hover:bg-black dark:bg-white/90 dark:text-black"
              >
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!prompt.trim()}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Send
              </button>
            )}
          </div>
          <div className="mt-1.5 flex justify-between px-1 text-[11px] text-black/40 dark:text-white/40">
            <span>Enter to send, Shift+Enter for a new line</span>
            <span>
              {prompt.length}/{MAX_PROMPT}
            </span>
          </div>
        </form>
      </div>
    </div>
  );
}
