import { cookies } from 'next/headers'
import CouponsPageClient from '../CouponsPageClient'

export const dynamic = 'force-dynamic'

export default async function CreatorCouponsPage() {
  const localeCookie = (await cookies()).get('luckread-ui-locale')?.value
  const locale = localeCookie === 'en-US' ? 'en-US' : 'zh-CN'
  return <CouponsPageClient locale={locale} />
}
