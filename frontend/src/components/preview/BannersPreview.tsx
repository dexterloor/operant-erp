'use client';

import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { COULD_NOT_REACH } from '@/copy/headings';
import { ITEMS_LIST } from '@/copy/items';
import { OVERVIEW } from '@/copy/overview';
import { LIST_STATES } from '@/copy/shell';
import { STOCK_COUNT } from '@/copy/stock';
import listStyles from '@/app/(app)/Lists.module.css';
import { FIXTURE_ONLY } from './fixtures/people';
import styles from './ComponentPreview.module.css';

const nothing = () => undefined;

/** Banners in their four tones, the two that come from the network or from other people, and the empty lists. The product's own words where it has them. */
export function BannersPreview() {
  return (
    <section className={styles.section} aria-labelledby="pv-banners" data-fixture={FIXTURE_ONLY}>
      <h2 id="pv-banners">Banners and empty lists</h2>

      <h3>Four tones</h3>
      <Banner tone="info" live="none" heading="Information">
        <p>Something to know. Nothing is wrong.</p>
      </Banner>
      <Banner tone="warning" live="none" heading="Warning">
        <p>Something to check before going on.</p>
      </Banner>
      <Banner tone="danger" live="none" heading="Refused or failed">
        <p>What happened, and what to do about it.</p>
      </Banner>
      <Banner tone="neutral" live="none" heading="A fact about this record" action={<Button>An action</Button>} />

      <h3>No connection</h3>
      <Banner tone="danger" icon="offline" live="none" heading={COULD_NOT_REACH} action={<Button onClick={nothing}>Retry</Button>}>
        <p>{LIST_STATES.refetchFailed}</p>
      </Banner>

      <h3>Someone else changed it</h3>
      <Banner tone="warning" live="none" heading={STOCK_COUNT.staleHeading} action={<Button onClick={nothing}>{STOCK_COUNT.countAgain}</Button>}>
        <p>{STOCK_COUNT.staleBodyUnknown('36')}</p>
        <p>{STOCK_COUNT.staleNext}</p>
      </Banner>

      <h3>Empty lists</h3>
      <div className={styles.grid}>
        <div className={listStyles.empty}>
          <p className={styles.overline}>Nothing made yet</p>
          <p className={listStyles.emptyHeading}>{ITEMS_LIST.noneYet}</p>
          <Button variant="primary">Add item</Button>
        </div>
        <div className={listStyles.empty}>
          <p className={styles.overline}>Nothing matches</p>
          <p className={listStyles.emptyHeading}>{ITEMS_LIST.noMatch('ZZZ')}</p>
          <p className={listStyles.emptyBody}>{ITEMS_LIST.noMatchNote}</p>
          <Button>Clear search</Button>
        </div>
        <div className={listStyles.empty}>
          <p className={styles.overline}>Nothing to do</p>
          <p className={listStyles.emptyHeading}>{OVERVIEW.nothing}</p>
          <p className={listStyles.emptyBody}>{OVERVIEW.nothingBody}</p>
        </div>
      </div>
    </section>
  );
}
