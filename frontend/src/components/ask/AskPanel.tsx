'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useId, type FormEvent, type ReactNode, type Ref } from 'react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { LiveRegion } from '@/components/ui/LiveRegion';
import { TextField } from '@/components/ui/TextField';
import { ASK, ASK_LINKS, ASK_TOPICS } from '@/copy/ask';
import { ASK_PAGES, pagesInstead } from '@/lib/ask/links';
import { isKnownTopic, type AskPart, type AskResult } from '@/lib/ask/results';
import { formatDateTime } from '@/lib/format/dates';
import { AskAnswer, AskPageLink } from './AskAnswer';
import styles from './Ask.module.css';

export type AskProblemResult = Exclude<AskResult, { kind: 'answered' | 'invalid' | 'session-ended' }>;

/** What the panel shows under the field. */
export type AskShown = { readonly kind: 'answer'; readonly question: string; readonly at: string; readonly parts: readonly AskPart[] } | { readonly kind: 'problem'; readonly problem: AskProblemResult };

export interface AskPanelProps {
  topics: readonly string[];
  timeZone: string;
  question: string;
  onQuestion: (text: string) => void;
  onExample: (text: string) => void;
  fieldError: string | undefined;
  waiting: boolean;
  onSend: () => void;
  outcome: AskShown | null;
  /** The two status regions' texts: what has arrived, and that it hasn't yet. */
  said: string;
  waitText: string;
  fieldRef: Ref<HTMLInputElement>;
  resultRef: Ref<HTMLHeadingElement>;
  /** A link was followed in this tab. */
  onLeave: () => void;
  onOpenFocus: (e: Event) => void;
  onCloseFocus: (e: Event) => void;
}

/**
 * The panel: a modal sheet on the right, the whole screen below 768 px, as the menu is on the left. No exit animation: focus moves
 * to the page as it closes. It shows what it is given; `Ask` holds the question and the answer.
 */
export function AskPanel({ topics, timeZone, question, onQuestion, onExample, fieldError, waiting, onSend, outcome, said, waitText, fieldRef, resultRef, onLeave, onOpenFocus, onCloseFocus }: AskPanelProps) {
  const id = useId();
  const privacyId = `${id}-privacy`;
  const waitId = `${id}-wait`;
  const known = topics.filter(isKnownTopic);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSend();
  };
  return (
    <Dialog.Portal>
      <Dialog.Overlay className={styles.overlay} />
      <Dialog.Content
        className={styles.panel}
        aria-describedby={undefined}
        onOpenAutoFocus={onOpenFocus}
        onCloseAutoFocus={onCloseFocus}
        // Tab from the last control goes round to the first, and Radix moves it there without scrolling: on a low screen, where the
        // bar isn't kept in view, the close button would have focus and not be on the screen. Not for a press of the mouse, which
        // gives focus too: what was pressed would move away before the button is let go, and the press would be lost.
        onFocus={(e) => {
          if (e.target.matches(':focus-visible')) e.target.scrollIntoView({ block: 'nearest' });
        }}
      >
        <div className={styles.bar}>
          <Dialog.Title>{ASK.ask}</Dialog.Title>
          <Dialog.Close className={styles.close} aria-label={ASK.close}>
            <X aria-hidden="true" width={20} height={20} strokeWidth={1.5} />
          </Dialog.Close>
        </div>
        <div className={styles.body}>
          {known.length > 0 && !waiting && outcome === null ? (
            <div className={styles.intro}>
              <p>{ASK.intro}</p>
              <ul className={styles.topics}>
                {known.map((topic) => {
                  const { label, example, unfinished } = ASK_TOPICS[topic];
                  return (
                    <li key={topic} className={styles.topic}>
                      <span>{label}</span>
                      <button type="button" className={styles.example} aria-label={unfinished?.name} onClick={() => onExample(example)}>
                        {unfinished?.button ?? example}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
          <p id={privacyId} className={styles.small}>
            {ASK.privacy}
          </p>
          {/* Posts to its own page if it is ever sent without our script: a question must never end up in the address. */}
          <form method="post" noValidate className={styles.form} onSubmit={submit}>
            <TextField
              ref={fieldRef}
              id={`${id}-question`}
              label={ASK.field}
              // Opened again while a question is open, the wait text is already there, and a region that appears full may go unread:
              // the field, which takes focus, says it too.
              describedBy={waiting ? `${privacyId} ${waitId}` : privacyId}
              error={fieldError}
              autoComplete="off"
              readOnly={waiting}
              value={question}
              onChange={(e) => onQuestion(e.currentTarget.value)}
            />
            <div>
              <Button type="submit" variant="primary" loading={waiting}>
                {ASK.ask}
              </Button>
            </div>
          </form>
          <p className={styles.small}>{ASK.kept}</p>
          <LiveRegion message={said} visuallyHidden />
          <LiveRegion id={waitId} message={waitText} />
          {outcome === null ? null : outcome.kind === 'answer' ? (
            <AskAnswer question={outcome.question} at={outcome.at} parts={outcome.parts} timeZone={timeZone} headingRef={resultRef} onLeave={onLeave} />
          ) : (
            <AskProblem problem={outcome.problem} topics={topics} timeZone={timeZone} headingRef={resultRef} onLeave={onLeave} />
          )}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  );
}

/** Why there is no answer. The heading takes focus and is described by the rest, so the banner is no live region. */
function AskProblem({ problem, topics, timeZone, headingRef, onLeave }: { problem: AskProblemResult; topics: readonly string[]; timeZone: string; headingRef: Ref<HTMLHeadingElement>; onLeave: () => void }) {
  const yourTime = (at: string | undefined) => (at === undefined ? null : <p>{ASK.yourTime(formatDateTime(at, timeZone))}</p>);
  const pages = pagesInstead(topics);
  const instead =
    pages.length === 0 ? null : (
      <div className={styles.instead}>
        <p>{ASK.instead}</p>
        <ul className={styles.pages}>
          {pages.map((page) => (
            <li key={page}>
              <AskPageLink href={ASK_PAGES[page]} onLeave={onLeave}>
                {ASK_LINKS[page]}
              </AskPageLink>
            </li>
          ))}
        </ul>
      </div>
    );
  const banner = (tone: 'warning' | 'danger', heading: string, body: ReactNode) => (
    <Banner ref={headingRef} tone={tone} heading={heading} describeBody>
      {body}
    </Banner>
  );
  switch (problem.kind) {
    case 'limited':
      return (
        <>
          {banner(
            'warning',
            ASK.notAsked,
            <>
              <p dir="auto">{problem.message}</p>
              {yourTime(problem.resetsAt)}
            </>,
          )}
          {instead}
        </>
      );
    case 'used-up':
      return (
        <>
          {banner(
            'warning',
            ASK.notAsked,
            <>
              <p>{ASK.usedUp}</p>
              {yourTime(problem.resetsAt)}
            </>,
          )}
          {instead}
        </>
      );
    case 'unavailable':
      return (
        <>
          {banner('warning', ASK.notAnswered, <p>{ASK.unavailable}</p>)}
          {instead}
        </>
      );
    case 'refused':
      return banner('danger', ASK.notAsked, <p dir="auto">{problem.message}</p>);
    case 'forbidden':
      return banner('danger', ASK.notAsked, <p>{ASK.forbidden}</p>);
    case 'lost':
      return banner('danger', ASK.lost, <p>{ASK.lostBody}</p>);
  }
}
