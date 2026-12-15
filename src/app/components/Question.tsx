import { useState, type CSSProperties, type FormEvent, type KeyboardEvent } from 'react';
import type { Answer, Member } from '../../core/model';
import { fromDateStr } from '../../core/dates';
import { thisWeek } from '../../smart/questions';
import { useHub, useRt } from '../context';
import { notifyAnswered } from '../question';
import { useAutosize } from '../ui/AutoTitle';
import { G } from '../ui/glyphs';
import { haptic } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import { useOverlays, Sheet } from '../ui/overlays';
import { Avatar, Button, GlyphButton, lineVars, Section, TextButton } from '../ui/primitives';

/**
 * Our question of the week, on Today: one question for both of us (smart/questions.ts), each
 * reading it about the other. I write my answer right on the card; my person's opens only once
 * mine is in ("Hila answered · yours opens it"). Before either of us answers, "another one" swaps
 * it for both. The weeks we've answered wait under it, to read again.
 */
export function QuestionCard() {
  const hub = useHub();
  const { openSheet } = useOverlays();
  const partner = hub.partner();
  const week = thisWeek();
  if (!partner) return null;
  const past = hub.answeredWeeks().filter((w) => w.week !== week);
  return (
    <Section
      className="question"
      id="question"
      title={
        <>
          <Icon name={G.question} className="icon--sm" />
          <span>Our question</span>
        </>
      }
      action={
        past.length ? (
          <TextButton onClick={() => openSheet((close) => <AnswersSheet onClose={close} />)}>
            {past.length === 1 ? 'The last one' : `The last ${past.length}`}
          </TextButton>
        ) : null
      }
    >
      <WeekQuestion week={week} partner={partner} swap />
    </Section>
  );
}

/** Enter sends, Shift+Enter is a new line. */
const isCommit = (e: KeyboardEvent) => e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing;

/** One week's question and our two answers: on Today (this week), and in the sheet of earlier ones. */
function WeekQuestion({ week, partner, swap }: { week: string; partner: Member; swap?: boolean }) {
  const hub = useHub();
  const me = hub.me();
  const mine = hub.answerOf(week, hub.meId);
  const theirs = hub.answerOf(week, partner.id);
  const [editing, setEditing] = useState(false);
  const { toast } = useOverlays();
  const question = hub.weekQuestionForMe(week);
  const canSwap = swap && hub.canSwapQuestion(week);
  return (
    <div className="qcard" style={lineVars(partner.color) as CSSProperties}>
      <div className="qcard__top">
        <p className="qcard__q" dir="auto">
          {question}
        </p>
        {canSwap ? (
          <GlyphButton
            icon={G.reload}
            filled
            className="qcard__swap"
            label="Another question"
            onClick={() => {
              const undo = hub.swapQuestion(week);
              if (!undo) return;
              haptic('select');
              toast(`Another one, for ${partner.name} too`, { undo });
            }}
          />
        ) : null}
      </div>
      {!mine || editing ? (
        <Write week={week} partner={partner} was={mine} onDone={() => setEditing(false)} />
      ) : (
        <Said member={me} who="You" answer={mine} onEdit={() => setEditing(true)} />
      )}
      {theirs && (mine || editing) ? (
        <Said member={partner} who={partner.name} answer={theirs} />
      ) : (
        <p className="qcard__wait">
          <Avatar member={partner} size="xs" />
          <span>{theirs ? `${partner.name} answered. Yours opens it.` : mine ? `${partner.name} hasn’t answered yet.` : `${partner.name} sees yours after answering too.`}</span>
        </p>
      )}
    </div>
  );
}

/** My answer being written (or changed): sent with Enter or Send, with Undo. */
function Write({ week, partner, was, onDone }: { week: string; partner: Member; was?: Answer; onDone: () => void }) {
  const hub = useHub();
  const rt = useRt();
  const { toast } = useOverlays();
  const [text, setText] = useState(was?.text ?? '');
  const field = useAutosize(text);
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    const first = !was;
    const undo = hub.answerQuestion(week, text);
    onDone();
    if (!undo) return;
    haptic('success');
    setText('');
    // My person hears it once Undo has had its moment (never for a change to what I'd said).
    toast(first ? `Sent to ${partner.name}` : 'Answer changed', { undo, onExpire: first ? () => notifyAnswered(rt, hub, week) : undefined });
  };
  return (
    <form className="qcard__write" onSubmit={send}>
      <textarea
        ref={field}
        rows={1}
        dir="auto"
        value={text}
        placeholder="Your answer"
        aria-label="Your answer"
        enterKeyHint="send"
        autoFocus={!!was}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (isCommit(e)) send(e);
          // Only the edit, not what it's in (ui/layers.ts): my answer stays as it was.
          if (e.key === 'Escape' && was) {
            e.preventDefault();
            onDone();
          }
        }}
        // Changing my answer and leaving it as it was: back to the answer.
        onBlur={() => {
          if (was && (!text.trim() || text.trim() === was.text)) onDone();
        }}
      />
      {text.trim() && text.trim() !== was?.text ? (
        <Button small type="submit" className="qcard__send">
          {was ? 'Save' : 'Send'}
        </Button>
      ) : null}
    </form>
  );
}

/** An answer, in its writer's colour; mine opens to be changed with a tap. */
function Said({ member, who, answer, onEdit }: { member: Member | undefined; who: string; answer: Answer; onEdit?: () => void }) {
  const body = (
    <>
      <span className="qsaid__who">
        <Avatar member={member} size="xs" />
        {who}
      </span>
      <span className="qsaid__text" dir="auto">
        {answer.text}
      </span>
    </>
  );
  const style = lineVars(member?.color) as CSSProperties;
  return onEdit ? (
    <button type="button" className="qsaid qsaid--mine" style={style} onClick={onEdit} aria-label={`Your answer: ${answer.text}. Change it`}>
      {body}
    </button>
  ) : (
    <div className="qsaid" style={style}>
      {body}
    </div>
  );
}

/** The weeks before this one: each question with our answers (and mine still to write, where it isn't). */
function AnswersSheet({ onClose }: { onClose: () => void }) {
  const hub = useHub();
  const partner = hub.partner();
  const week = thisWeek();
  const weeks = hub.answeredWeeks().filter((w) => w.week !== week);
  return (
    <Sheet title="Our questions" onClose={onClose}>
      {partner && weeks.length ? (
        <ul className="qweeks">
          {weeks.map((w) => (
            <li key={w.week}>
              <p className="qweeks__when">{fromDateStr(w.week).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
              <WeekQuestion week={w.week} partner={partner} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">The questions you’ve both answered wait here.</p>
      )}
    </Sheet>
  );
}
