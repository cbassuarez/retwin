import { Box, MoveHorizontal, Ruler, Save, SlidersHorizontal, type LucideIcon } from 'lucide-react'
import type { StepId } from './StepDialog'

const icons: Record<StepId, LucideIcon> = {
  key: SlidersHorizontal,
  twin: Box,
  lines: MoveHorizontal,
  check: Ruler,
  save: Save,
}

export function WorkflowIcon({ step }: { step: StepId }) {
  const Icon = icons[step]
  return <Icon size={18} strokeWidth={1.55} aria-hidden />
}
