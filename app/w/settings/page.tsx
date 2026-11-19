'use client'

// Settings (plan 08 P4): the company's books, accounts, opening balances, and its people and roles, each V2's own screen.
import { PlaceList } from '@/components/lcapix/workspace/places'
import { BooksKeptIn } from '@/components/lcapix/workspace/books-kept-in'

export default function Page() {
  return <PlaceList screen="/w/settings" question="How are the company's books set up, and who can do what?"><BooksKeptIn /></PlaceList>
}
