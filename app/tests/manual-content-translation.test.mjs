import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const translation = readFileSync(resolve(process.cwd(), 'components/ManualContentTranslation.tsx'), 'utf8')
const postDetail = readFileSync(
  resolve(process.cwd(), 'app/(drawer)/(tabs)/(index,search,messages,grok,video,notifications)/post/[id].tsx'),
  'utf8',
)

test('native post detail exposes explicit 53-locale manual translation', () => {
  expect(translation).toMatch(/LOCALE_MANIFEST\.locales/)
  expect(translation).toMatch(/sourceLanguage/)
  expect(translation).toMatch(/targetLanguage/)
  expect(translation).toMatch(/mode: 'MANUAL'/)
  expect(translation).toMatch(/\/translations/)
  expect(postDetail).toMatch(/ManualContentTranslation/)
})

test('native translation is user-triggered and does not auto-translate on mount', () => {
  expect(translation).not.toMatch(/useEffect\s*\(/)
  expect(translation).toMatch(/onPress=\{\(\) => void translate\(\)\}/)
})
