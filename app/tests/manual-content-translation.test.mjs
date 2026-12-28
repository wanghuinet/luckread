import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const translation = readFileSync(resolve(process.cwd(), 'components/ManualContentTranslation.tsx'), 'utf8')
const postDetail = readFileSync(
  resolve(process.cwd(), 'app/(drawer)/(tabs)/(index,search,messages,grok,video,notifications)/post/[id].tsx'),
  'utf8',
)

test('native post detail exposes explicit 53-locale manual translation', () => {
  assert.match(translation, /LOCALE_MANIFEST\.locales/)
  assert.match(translation, /sourceLanguage/)
  assert.match(translation, /targetLanguage/)
  assert.match(translation, /mode: 'MANUAL'/)
  assert.match(translation, /\/translations/)
  assert.match(postDetail, /ManualContentTranslation/)
})

test('native translation is user-triggered and does not auto-translate on mount', () => {
  assert.doesNotMatch(translation, /useEffect\s*\(/)
  assert.match(translation, /onPress=\{\(\) => void translate\(\)\}/)
})
