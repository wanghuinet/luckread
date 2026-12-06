import { notFound } from 'next/navigation'

import CreatorCoupons from '../../creator-center/CreatorCoupons'

export const dynamic = 'force-dynamic'

export default function CreatorCouponsE2EPage() {
  if (process.env.NODE_ENV === 'production' || process.env.LUCKREAD_ENABLE_LOCAL_E2E !== '1') {
    notFound()
  }

  return (
    <main>
      <CreatorCoupons locale="zh-CN" />
    </main>
  )
}
