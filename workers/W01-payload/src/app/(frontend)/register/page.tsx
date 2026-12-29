import '../../../styles/account-auth.css'
import RegisterForm from './RegisterForm'
import { cookies } from 'next/headers'
import PublicLanguageToggle from '../i18n/PublicLanguageToggle'
import { normalizePublicLocale } from '../i18n/public-locale'
import devPolicy from '../../../../../../artifacts/mapping-0/priv004-approved-policy-instance-2026-09-27.json'
import prodPolicy from '../../../../../../artifacts/mapping-0/priv004-production-policy-instance-2026-09-27.json'

const runtimeEnvironment =
  process.env.CLOUDFLARE_ENV ??
  (process.env.NODE_ENV === 'production' ? 'production' : 'development')

const policyVersion =
  runtimeEnvironment.toLowerCase() === 'production'
    ? prodPolicy.policyVersion
    : devPolicy.policyVersion

export default async function RegisterPage() {
  const locale = normalizePublicLocale((await cookies()).get('luckread-ui-locale')?.value)
  return <><div className="fixed right-4 top-4 z-50"><PublicLanguageToggle locale={locale} /></div><RegisterForm policyVersion={policyVersion} locale={locale} /></>
}
