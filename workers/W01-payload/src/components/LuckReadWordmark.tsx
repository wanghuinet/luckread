type Props = { className?: string; label?: string }

/** LuckRead's canonical lowercase wordmark: custom-tracked text with the blue terminal dot. */
export default function LuckReadWordmark({ className = '', label = 'luckread.' }: Props) {
  return (
    <span aria-label={label} className={`inline-flex items-baseline whitespace-nowrap font-sans font-extrabold leading-none tracking-[-0.075em] ${className}`}>
      <span>luckread</span><span aria-hidden="true" className="ml-[0.035em] text-[#3b82f6]">.</span>
    </span>
  )
}
