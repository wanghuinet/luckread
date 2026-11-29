import { notFound } from 'next/navigation'

import CreatorMembershipPlans from '../../(frontend)/creator-center/CreatorMembershipPlans'

export const dynamic = 'force-dynamic'

export default function CreatorMembershipPlansE2EPage() {
  if (process.env.NODE_ENV === 'production' || process.env.LUCKREAD_ENABLE_LOCAL_E2E !== '1') {
    notFound()
  }

  return (
    <main>
      <CreatorMembershipPlans locale="zh-CN" />
    </main>
  )
}
