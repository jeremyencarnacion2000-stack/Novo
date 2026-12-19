'use client'

import dynamic from 'next/dynamic'
import { Suspense } from 'react'

const ChecklistClient = dynamic(() => import('@/components/checklist-client'), { ssr: false })

export default function ChecklistPage() {
  return <Suspense fallback={null}><ChecklistClient /></Suspense>
}
