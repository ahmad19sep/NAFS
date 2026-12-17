import type { Metadata } from 'next'
import SearchClient from './SearchClient'

export const metadata: Metadata = { title: 'Search' }

// Static shell: the index is fetched in the browser so the field is usable
// the moment the screen appears.
export default function SearchPage() {
  return <SearchClient />
}
