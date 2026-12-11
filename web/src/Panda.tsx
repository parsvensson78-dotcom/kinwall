// The voice assistant's face: a round panda drawn here (no artwork from anywhere else).
// It blinks while it waits, perks its ears up while listening, looks up while thinking and
// moves its mouth while talking. All of it is CSS on the SVG's parts (.panda-* in styles.css),
// and it holds still for people who ask for less motion.
export type PandaMood = 'ready' | 'listening' | 'thinking' | 'speaking'

const INK = '#2a2a2e'

/** `glasses`: the talking-mode assistant, so the family can see which of the two is listening. */
export function Panda({ mood = 'ready', size = 120, glasses = false }: { mood?: PandaMood; size?: number; glasses?: boolean }) {
  return (
    <svg className={`panda panda-${mood}`} width={size} height={size} viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <g className="panda-head">
        <circle className="panda-ear panda-ear-l" cx="27" cy="30" r="16" fill={INK} />
        <circle className="panda-ear panda-ear-r" cx="93" cy="30" r="16" fill={INK} />
        <circle cx="27" cy="31" r="7" fill="#5a5a62" />
        <circle cx="93" cy="31" r="7" fill="#5a5a62" />
        <ellipse cx="60" cy="66" rx="47" ry="43" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <ellipse cx="41" cy="60" rx="12" ry="16" transform="rotate(28 41 60)" fill={INK} />
        <ellipse cx="79" cy="60" rx="12" ry="16" transform="rotate(-28 79 60)" fill={INK} />
        <g className="panda-eyes">
          <g className="panda-eye">
            <circle cx="43" cy="59" r="6" fill="#fff" />
            <circle className="panda-pupil" cx="43" cy="60" r="3.6" fill={INK} />
            <circle className="panda-pupil" cx="44.4" cy="58.4" r="1.4" fill="#fff" />
          </g>
          <g className="panda-eye">
            <circle cx="77" cy="59" r="6" fill="#fff" />
            <circle className="panda-pupil" cx="77" cy="60" r="3.6" fill={INK} />
            <circle className="panda-pupil" cx="78.4" cy="58.4" r="1.4" fill="#fff" />
          </g>
        </g>
        {glasses && (
          <g className="panda-glasses" fill="none" stroke="#c98a1e" strokeWidth="3">
            <circle cx="43" cy="59" r="11" fill="#fff" fillOpacity="0.12" />
            <circle cx="77" cy="59" r="11" fill="#fff" fillOpacity="0.12" />
            <path d="M54 57 Q60 53 66 57" strokeLinecap="round" />
          </g>
        )}
        <ellipse cx="30" cy="80" rx="8" ry="4.5" fill="#ffb3c4" opacity="0.85" />
        <ellipse cx="90" cy="80" rx="8" ry="4.5" fill="#ffb3c4" opacity="0.85" />
        <path d="M54 72 Q60 68 66 72 Q63 77 60 77 Q57 77 54 72 Z" fill={INK} />
        <path className="panda-smile" d="M51 81 Q55.5 86 60 81 Q64.5 86 69 81" fill="none" stroke={INK} strokeWidth="2.2" strokeLinecap="round" />
        <g className="panda-mouth">
          <ellipse cx="60" cy="87" rx="8.5" ry="8" fill="#7c2a3c" />
          <ellipse cx="60" cy="91.5" rx="5.5" ry="3.2" fill="#ff8fa6" />
        </g>
      </g>
      <g className="panda-dots" fill="var(--accent, #6d5efc)">
        <circle cx="96" cy="12" r="3.5" />
        <circle cx="106" cy="8" r="3.5" />
        <circle cx="116" cy="4" r="3.5" />
      </g>
    </svg>
  )
}
