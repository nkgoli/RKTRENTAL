import { redirect } from 'next/navigation';

/** What stands here until the place itself is built. */
export default async function MoneyPage({
  searchParams,
}: {
  searchParams: Promise<{ add?: string }>;
}) {
  const { add } = await searchParams;
  redirect(add === 'cost' ? '/returns?add=cost' : '/returns');
}
