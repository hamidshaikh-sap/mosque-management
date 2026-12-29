import { headers } from 'next/headers';
import { CHOSEN_KEY } from '@/lib/chosen-key';

// The same check as chosenMosque(), before anything is drawn, so the search never flashes up.
const RULE = `(function(){try{var c=JSON.parse(localStorage.getItem(${JSON.stringify(CHOSEN_KEY)}));if(c&&/^[a-z0-9-]+$/.test(c.slug))location.replace('/m/'+c.slug)}catch(e){}})()`;

/** The first page, opened with a mosque chosen, goes straight to that mosque. */
export async function GoToChosen() {
  return (
    <script
      nonce={(await headers()).get('x-nonce') ?? undefined}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: RULE }}
    />
  );
}
