import { notFound } from 'next/navigation';

/** Any other address on the public host gets this site's own "not found" page. */
export default function Rest() {
  notFound();
}
