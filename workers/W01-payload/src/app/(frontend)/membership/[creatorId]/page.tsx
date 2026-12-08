import MembershipPurchaseClient from './MembershipPurchaseClient'

type MembershipPurchasePageProps = { params: Promise<{ creatorId: string }> }

export const dynamic = 'force-dynamic'

export default async function MembershipPurchasePage({ params }: MembershipPurchasePageProps) {
  const { creatorId } = await params
  return <MembershipPurchaseClient creatorId={creatorId} />
}
