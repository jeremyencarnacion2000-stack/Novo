import { redirect } from 'next/navigation'

export default async function ArtistPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect('/music?' + new URLSearchParams({ artist: id }))
}
