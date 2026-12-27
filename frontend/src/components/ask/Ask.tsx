'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { Sparkles } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { focusPageTop } from '@/components/shell/RouteFocus';
import { Button } from '@/components/ui/Button';
import { useLiveRegion, useWaitStatus } from '@/components/ui/LiveRegion';
import { ASK, missingFrom } from '@/copy/ask';
import type { AskPart, AskResult } from '@/lib/ask/results';
import { AskPanel, type AskShown } from './AskPanel';

export interface AskProps {
  /** What this person can ask about, in the server's order; one this build doesn't know is allowed. */
  topics: readonly string[];
  /** The element in the top bar the button goes into. */
  slot: HTMLElement;
  path: string;
  /** Whether this page has the button. Without it the question and the answer are still kept. */
  offered: boolean;
  timeZone: string;
  /** Sends one question, once. It counts against the person's day, so nothing here calls it but a press. */
  ask: (question: string) => Promise<AskResult>;
}

/** What is said when an answer arrives: every part's answer and its note, then where the rows are, when any are shown. */
const spoken = (parts: readonly AskPart[]) =>
  [...parts.flatMap((p) => (p.note === null ? [p.answer] : [p.answer, p.note])), ...(parts.some((p) => p.rows !== null) ? [ASK.seeList] : [])].join(' ');

/**
 * The Ask button and its panel. One question at a time and one answer on screen, kept in this component's state and nowhere else.
 *
 * Closing the panel, or leaving the page, only hides it: a question that is open goes on, and its answer waits. While an answer,
 * or the reason there is none, waits to be looked at, the button says which; nothing is announced and focus doesn't move.
 *
 * Where focus goes when the panel closes: to the button, or to the new page's heading when the page has changed. Radix would
 * return it to the button either way, after `RouteFocus` had moved it to the heading.
 */
export function Ask({ topics, slot, path, offered, timeZone, ask }: AskProps) {
  const [open, setOpen] = useState(false);
  const [shownPath, setShownPath] = useState(path);
  const [question, setQuestion] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [waiting, setWaiting] = useState(false);
  const [outcome, setOutcome] = useState<AskShown | null>(null);
  const [unread, setUnread] = useState<'answer' | 'problem' | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ n: number; to: 'field' | 'result' } | null>(null);
  const live = useLiveRegion();
  const waitText = useWaitStatus(waiting, ASK.waiting);

  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLHeadingElement>(null);
  /** Blocks a second press before React has rendered the first. */
  const sending = useRef(false);
  /** Where opening the panel puts focus: the field, or the heading of a result that arrived while it was closed. */
  const landOn = useRef<'field' | 'result'>('field');
  const now = useRef({ open, path });
  const openedOn = useRef(path);

  // Another page: the panel closes and keeps what it holds. Coming back doesn't open it again.
  if (shownPath !== path) {
    setShownPath(path);
    setOpen(false);
  }

  useLayoutEffect(() => {
    now.current = { open, path };
  }, [open, path]);

  useLayoutEffect(() => {
    if (focusTarget === null) return;
    (focusTarget.to === 'field' ? field : result).current?.focus();
  }, [focusTarget]);

  const changeOpen = (next: boolean) => {
    // An earlier answer is not said again when the panel is opened or closed.
    live.clear();
    if (next) {
      openedOn.current = path;
      setUnread(null);
    }
    setOpen(next);
  };

  /** No answer: focus goes to why, now or at the next opening, and until then the button says it. */
  const landProblem = (to: 'field' | 'result') => {
    if (now.current.open) {
      setFocusTarget((cur) => ({ n: (cur?.n ?? 0) + 1, to }));
      return;
    }
    landOn.current = to;
    setUnread('problem');
  };

  /** The question was refused, and why is under the field. Focus going there reads it out; when focus is there already, it is said. */
  const refuseInField = (why: string) => {
    if (document.activeElement === field.current) live.announce(why);
    else field.current?.focus();
  };

  const settle = (asked: string, r: AskResult) => {
    setWaiting(false);
    // The browser is on its way to the sign-in page.
    if (r.kind === 'session-ended') return;
    if (r.kind === 'invalid') {
      setFieldError(r.message);
      if (now.current.open) refuseInField(r.message);
      else landProblem('field');
      return;
    }
    if (r.kind !== 'answered') {
      setOutcome({ kind: 'problem', problem: r });
      landProblem('result');
      return;
    }
    setOutcome({ kind: 'answer', question: asked, at: new Date().toISOString(), parts: r.parts });
    if (now.current.open) {
      // Focus stays where it is, usually in the field.
      live.announce(spoken(r.parts));
      return;
    }
    setUnread('answer');
    landOn.current = 'result';
  };

  const send = async () => {
    if (sending.current) return;
    // Only the start of a question: the server would ask which item is meant, and count it. Nothing is sent and what is shown stays.
    const missing = missingFrom(question);
    if (missing !== undefined) {
      setFieldError(missing);
      refuseInField(missing);
      return;
    }
    sending.current = true;
    const asked = question;
    live.clear();
    landOn.current = 'field';
    setFieldError(undefined);
    setOutcome(null);
    setUnread(null);
    setWaiting(true);
    // A fault on the way is a lost answer: the question may have been counted.
    const r = await ask(asked).catch((): AskResult => ({ kind: 'lost' }));
    sending.current = false;
    settle(asked, r);
  };

  const trigger = (
    <Dialog.Trigger asChild ref={button}>
      <Button icon={<Sparkles aria-hidden="true" width={16} height={16} strokeWidth={1.5} />}>
        {unread === null ? ASK.ask : unread === 'answer' ? ASK.answerReady : ASK.noAnswer}
      </Button>
    </Dialog.Trigger>
  );

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      {offered ? createPortal(trigger, slot) : null}
      <AskPanel
        topics={topics}
        timeZone={timeZone}
        question={question}
        onQuestion={(text) => {
          setQuestion(text);
          // It was about the text before. Emptied, the region says the same refusal again if it comes again.
          setFieldError(undefined);
          live.clear();
        }}
        onExample={(text) => {
          live.clear();
          // Before focus moves, so that the cursor can be put after the text: an example may be the start of a question.
          flushSync(() => {
            setQuestion(text);
            setFieldError(undefined);
          });
          field.current?.focus();
          field.current?.setSelectionRange(text.length, text.length);
        }}
        fieldError={fieldError}
        waiting={waiting}
        onSend={() => void send()}
        outcome={outcome}
        said={live.message}
        waitText={waitText}
        fieldRef={field}
        resultRef={result}
        onLeave={() => changeOpen(false)}
        onOpenFocus={(e) => {
          e.preventDefault();
          (landOn.current === 'result' ? result : field).current?.focus();
          landOn.current = 'field';
        }}
        onCloseFocus={(e) => {
          e.preventDefault();
          // Open again already (or React's double run in development): the panel has focus and keeps it.
          if (now.current.open) return;
          if (now.current.path === openedOn.current && button.current !== null) button.current.focus();
          else focusPageTop();
        }}
      />
    </Dialog.Root>
  );
}
