import type { ReactNode } from 'react'
import { t } from '../locales/index.ts'
import type { EditorToolbarState } from '../service.ts'
import { Tabs } from '../ui/index.ts'
import css from './editor.module.css'

/** The second tab shows paged source when the editor cannot load a document. */
export function EditorModeToggle({ mode, readOnly, onChange }: {
  mode: EditorToolbarState['mode']
  readOnly: boolean
  onChange: (mode: EditorToolbarState['mode']) => void
}): ReactNode {
  const preview = t('preview')
  const source = readOnly ? t('viewSource') : t('edit')
  return (
    <Tabs
      className={css.editorModeToggle}
      value={mode}
      ariaLabel={`${preview} / ${source}`}
      options={[{ value: 'preview', label: preview }, { value: 'edit', label: source }]}
      onChange={(next) => { onChange(next as EditorToolbarState['mode']) }}
    />
  )
}
