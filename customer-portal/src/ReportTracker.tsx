import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Circle, Clock } from 'lucide-react';
import {
  incidentTime, localizedSupportResponse, requestErrorMessage, sendEvidence,
  trackReportByPhone, validateFiles, validatePhone, type TrackingResult,
} from './customerApi';
import { useLanguage } from './i18n';
import type { CopyKey, Message } from './messages';
import { UploadImages } from './UploadImages';

const statusLabels = {
  received: 'statusReceived', in_review: 'statusUnderReview', resolved: 'statusResolved',
} as const satisfies Record<TrackingResult['status'], CopyKey>;

const stageStates = {
  complete: { label: 'stageComplete', Icon: Check },
  active: { label: 'stageActive', Icon: Clock },
  pending: { label: 'stagePending', Icon: Circle },
} as const;

function ReportProgress({ tracking }: { tracking: TrackingResult }) {
  const { locale, t } = useLanguage();
  const stages = [
    { label: 'statusReceived', at: tracking.received_at, state: 'complete' },
    {
      label: 'statusUnderReview', at: tracking.evaluation_started_at,
      state: tracking.step === 3 ? 'complete' : tracking.step === 2 ? 'active' : 'pending',
    },
    {
      label: 'statusResultReturned', at: tracking.response?.updated_at,
      state: tracking.response ? 'complete' : 'pending',
    },
  ] as const;

  return (
    <ol className="tracking-progress" aria-label={t('trackingProgress')}>
      {stages.map(({ label, at, state }) => {
        const { Icon, label: stateLabel } = stageStates[state];
        return (
          <li key={label} data-state={state} aria-current={state === 'active' ? 'step' : undefined}>
            <span className="progress-marker"><Icon size={15} aria-hidden="true" /></span>
            <div className="tracking-stage">
              <strong>{t(label)}</strong>
              {at ? <time dateTime={at}>{incidentTime(at, locale)}</time>
                : state !== 'pending' && <span>{t('stageTimeUnavailable')}</span>}
            </div>
            <span className="stage-state">{t(stateLabel)}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function ReportTracker({ initialCode, onHelp, onNewRequest }: {
  initialCode: string; onHelp: () => void; onNewRequest: () => void;
}) {
  const { language, locale, t } = useLanguage();
  const [phone, setPhone] = useState(initialCode);
  const [results, setResults] = useState<TrackingResult[]>([]);
  const [filesByReport, setFilesByReport] = useState<Record<string, File[]>>({});
  const [busy, setBusy] = useState<'lookup' | string | null>(null);
  const [error, setError] = useState<Message>();
  const [noticeByReport, setNoticeByReport] = useState<Record<string, CopyKey>>({});
  const inFlight = useRef(false);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const firstReportId = results[0]?.id;

  useEffect(() => {
    if (firstReportId) resultHeading.current?.focus();
  }, [firstReportId]);

  useEffect(() => {
    if (!initialCode.trim() || validatePhone(initialCode)) return;
    void fetchByPhone(initialCode);
  }, [initialCode]);

  async function fetchByPhone(targetPhone: string) {
    if (inFlight.current) return;
    setResults([]);
    setFilesByReport({});
    setNoticeByReport({});
    const phoneError = validatePhone(targetPhone);
    if (phoneError) {
      setError(phoneError);
      return;
    }
    inFlight.current = true;
    setBusy('lookup');
    setError(undefined);
    try {
      const data = await trackReportByPhone(targetPhone);
      setPhone(data.phone);
      setResults(data.items);
    } catch (failure) {
      setError(requestErrorMessage(failure, 'trackerFallback'));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await fetchByPhone(phone);
  }

  async function upload(event: FormEvent<HTMLFormElement>, item: TrackingResult) {
    event.preventDefault();
    if (inFlight.current || !item.evidence_request_id) return;
    const files = filesByReport[item.id] ?? [];
    const validation = validateFiles(files);
    if (!files.length || validation) {
      setError(validation ?? 'imageRequired');
      return;
    }
    inFlight.current = true;
    setBusy(item.id);
    setError(undefined);
    try {
      const updated = await sendEvidence(item, files);
      setResults((current) =>
        current.map((entry) => (entry.id === item.id ? { ...entry, ...updated } : entry)),
      );
      setFilesByReport((current) => ({ ...current, [item.id]: [] }));
      setNoticeByReport((current) => ({ ...current, [item.id]: 'evidenceReceived' }));
    } catch (failure) {
      setError(requestErrorMessage(failure, 'trackerFallback'));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  return (
    <section className="surface tracker">
      <h2>{t('trackerHeading')}</h2>
      <form className="tracker-form" onSubmit={(event) => void lookup(event)} noValidate>
        <div className="field">
          <label htmlFor="lookup-phone">{t('phoneLabel')} <span className="required">{t('required')}</span></label>
          <input id="lookup-phone" type="tel" inputMode="tel" autoComplete="tel" required maxLength={20}
            value={phone} disabled={busy !== null} placeholder={t('enterPhone')}
            onChange={(event) => {
              setPhone(event.target.value);
              setResults([]);
              setFilesByReport({});
              setError(undefined);
              setNoticeByReport({});
            }} />
        </div>
        <button className="button primary" type="submit" disabled={busy !== null}>
          {t(busy === 'lookup' ? 'checking' : 'lookUp')}
        </button>
      </form>
      {error && <p className="form-error" role="alert">{t(error)}</p>}
      {results.map((tracking, index) => {
        const response = tracking.response;
        const responseText = response && localizedSupportResponse(response.message, language);
        const notice = noticeByReport[tracking.id];
        return (
          <section key={tracking.id} className="tracking-result" aria-labelledby={`tracking-report-id-${tracking.id}`}>
            <div className="tracking-id">
              <h3 id={`tracking-report-id-${tracking.id}`} ref={index === 0 ? resultHeading : undefined} tabIndex={-1}>
                {t('reportId')}
              </h3>
              <div className="code-row"><code>{tracking.id}</code></div>
            </div>
            <div className="status-heading">
              <h3>{t('currentStatus')}</h3>
              <span className="status-chip" data-status={tracking.status}>
                {t(tracking.response ? 'statusResultReturned' : statusLabels[tracking.status])}
              </span>
            </div>
            <p className="muted">{t('lastUpdated')} <time dateTime={tracking.updated_at}>{incidentTime(tracking.updated_at, locale)}</time></p>
            <ReportProgress tracking={tracking} />
            <section className="support-response" aria-labelledby={`support-response-title-${tracking.id}`}>
              <h3 id={`support-response-title-${tracking.id}`}>{t('supportResponse')}</h3>
              {response && responseText ? (
                <>
                  <p className="narrative" dir="auto" lang={responseText.lang}>{responseText.text}</p>
                  <p className="muted">{t('lastUpdated')}{' '}
                    <time dateTime={response.updated_at}>{incidentTime(response.updated_at, locale)}</time>
                  </p>
                </>
              ) : <p className="muted">{t(tracking.status === 'resolved' ? 'responseUnpublished' : 'responsePending')}</p>}
            </section>
            {notice && <p className="form-success" role="status">{t(notice)}</p>}
            {tracking.evidence_request_id && (
              <form className="additional-evidence" onSubmit={(event) => void upload(event, tracking)}>
                <h3>{t('evidenceRequested')}</h3>
                {tracking.evidence_request && <p className="narrative" dir="auto">{tracking.evidence_request}</p>}
                <UploadImages
                  files={filesByReport[tracking.id] ?? []}
                  onChange={(next) => setFilesByReport((current) => ({ ...current, [tracking.id]: next }))}
                  disabled={busy !== null}
                />
                <button className="button primary" type="submit" disabled={busy !== null}>
                  {t(busy === tracking.id ? 'sendingEvidence' : 'sendEvidence')}
                </button>
              </form>
            )}
          </section>
        );
      })}
      {results.length > 0 && (
        <div className="tracking-actions">
          <button className="button secondary" type="button" disabled={busy !== null} onClick={onHelp}>{t('backToHub')}</button>
          <button className="button primary" type="button" disabled={busy !== null} onClick={onNewRequest}>{t('newRequest')}</button>
        </div>
      )}
    </section>
  );
}