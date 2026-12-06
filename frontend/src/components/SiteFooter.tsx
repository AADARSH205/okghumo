import { useState, type FormEvent } from 'react';
import type { AppView } from './SiteHeader';
import { WhatsAppIcon } from './WhatsAppFloat';
import { buildWhatsAppUrl, formatWhatsAppDisplay } from '../utils/whatsapp';

export interface SiteFooterProps {
  onSwitchView: (next: AppView) => void;
  onSelectPrompt: (prompt: string) => void;
  businessNumber?: string | null;
}

const CDN = 'https://d1kxjw4xo8k4dx.cloudfront.net/uploads/images';

const FOOTER_STAMPS = [
  {
    label: '16km Rafting',
    price: '₹1,000',
    image: `${CDN}/1774815317587-nc19k1l1-WhatsApp_Image_2026-03-30_at_01.41.01__2_.jpeg`,
    style: { left: '2%', top: '6%', '--r': '-8deg' } as React.CSSProperties,
  },
  {
    label: '83m OG Bungee',
    price: '₹4,300',
    image: `${CDN}/1774810087476-ajumx55q-1773671626234-di2yqfh9-Jumpin_4.png`,
    style: { left: '24%', top: '30%', '--r': '6deg' } as React.CSSProperties,
  },
  {
    label: '117m Himalayan',
    price: '₹4,600',
    image: `${CDN}/Extreme_Highest_Bungee_Image1.webp`,
    style: { left: '47%', top: '2%', '--r': '-3deg' } as React.CSSProperties,
  },
  {
    label: '219m Maa Ganga',
    price: '₹5,800',
    image: `${CDN}/MaaGangaBungee.webp`,
    style: { left: '66%', top: '34%', '--r': '9deg' } as React.CSSProperties,
  },
  {
    label: 'Jaipur Safari',
    price: '₹1,500',
    image: `${CDN}/Jaipur+-+bucketlistt.com+(cities+page).webp`,
    style: { left: '12%', top: '52%', '--r': '4deg' } as React.CSSProperties,
  },
  {
    label: 'Abu Skydive',
    price: '₹35,399',
    image: `${CDN}/file_00000000100c81f5b89b0da01e70867f.avif`,
    style: { left: '56%', top: '58%', '--r': '-10deg' } as React.CSSProperties,
  },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const PHONE_PATTERN = /^\+?\d[\d\s-]{8,14}$/;

export default function SiteFooter({ onSwitchView, onSelectPrompt, businessNumber }: SiteFooterProps) {
  const [contact, setContact] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const handleDispatchSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = contact.trim();
    if (!EMAIL_PATTERN.test(trimmed) && !PHONE_PATTERN.test(trimmed)) {
      setStatusMsg({
        ok: false,
        text: 'Enter a valid email address or +91 phone number.',
      });
      return;
    }
    const isPhone = PHONE_PATTERN.test(trimmed);
    setStatusMsg({
      ok: true,
      text: isPhone
        ? `We can open WhatsApp for ${trimmed}; this demo does not store alert subscriptions.`
        : `Thanks — this demo does not store alert subscriptions or send email.`,
    });
    setContact('');
  };

  const scrollCustomerSection = (selector: string) => {
    onSwitchView('customer');
    window.setTimeout(() => {
      const target = document.querySelector(selector);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
  };

  const askReceptionist = (prompt: string) => {
    onSwitchView('customer');
    onSelectPrompt(prompt);
    window.setTimeout(() => {
      const target = document.querySelector('#receptionist');
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
  };

  return (
    <footer className="ftr" data-testid="site-footer">
      <div className="wrap">
        <div className="ftr-top">
          <div>
            <span className="eyebrow" style={{ color: '#b9b3a8' }}>
              Wish you were on the river
            </span>
            <h2 style={{ marginTop: 18 }}>
              Send yourself <em>somewhere.</em>
            </h2>
            <p style={{ marginTop: 20, color: '#cfc8bb', maxWidth: '42ch' }}>
              One base camp dispatch a week: freed-up Saturday raft seats, rapid water levels,
              and Rishikesh canyon openings. No spam, ever.
            </p>
            <div style={{ maxWidth: 460 }}>
              <form onSubmit={handleDispatchSubmit} noValidate>
                <div className="news">
                  <label className="sr" htmlFor="nl-footer">
                    Email or phone for Saturday dispatch alerts
                  </label>
                  <input
                    id="nl-footer"
                    data-testid="newsletter-email"
                    type="text"
                    placeholder="you@email.com or +91 98..."
                    value={contact}
                    onChange={(event) => setContact(event.target.value)}
                  />
                  <button
                    type="submit"
                    className="btn sun sm"
                    data-testid="newsletter-submit"
                  >
                    Notify me
                  </button>
                </div>
                {statusMsg && (
                  <p
                    data-testid="newsletter-msg"
                    role="status"
                    style={{
                      marginTop: 10,
                      fontSize: 14,
                      color: statusMsg.ok ? '#9fd3b6' : '#f6a58c',
                    }}
                  >
                    {statusMsg.text}
                  </p>
                )}
              </form>
            </div>
          </div>

          <div className="collage" aria-hidden="true">
            {FOOTER_STAMPS.map((stamp) => (
              <div key={stamp.label} className="fstamp" style={stamp.style}>
                <img src={stamp.image} alt="" width={160} height={200} loading="lazy" />
                <span>
                  {stamp.label}
                  <b>{stamp.price}</b>
                </span>
              </div>
            ))}

            <div className="postmark" style={{ right: '4%', top: '2%' }}>
              <span>
                Rishikesh<b>OKGHUMO</b>Ganga Rapids
              </span>
            </div>

            <svg
              className="waves"
              style={{ right: '0%', bottom: '4%' }}
              viewBox="0 0 220 70"
              fill="none"
              stroke="rgba(244,239,230,.4)"
              strokeWidth="2"
            >
              <path d="M0 10 q 18 -10 36 0 t 36 0 t 36 0 t 36 0 t 36 0 t 36 0" />
              <path d="M0 24 q 18 -10 36 0 t 36 0 t 36 0 t 36 0 t 36 0 t 36 0" />
              <path d="M0 38 q 18 -10 36 0 t 36 0 t 36 0 t 36 0 t 36 0 t 36 0" />
              <path d="M0 52 q 18 -10 36 0 t 36 0 t 36 0 t 36 0 t 36 0 t 36 0" />
            </svg>
          </div>
        </div>

        <div className="ftr-cols">
          <div>
            <h4>Base Camp &amp; Offices</h4>
            <p style={{ color: '#cfc8bb', fontSize: 15 }}>
              901, Awas Vikas, Rishikesh, Uttarakhand 249201
            </p>
            <p style={{ color: '#cfc8bb', fontSize: 14, marginTop: 6 }}>
              4th Floor, iHub, KCG Campus, Navrangpura, Ahmedabad 380015
            </p>
            <p style={{ color: '#cfc8bb', fontSize: 14, marginTop: 6 }}>
              24/7 Expert Support · Pay 10% to Reserve
            </p>
            <a href="tel:+918511838237" data-testid="footer-phone" style={{ marginTop: 10 }}>
              +91 85118 38237
            </a>
            <a
              href={buildWhatsAppUrl(
                'Hi! I would like to check slots and book an experience.',
                businessNumber
              )}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="footer-whatsapp"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#9fd3b6' }}
            >
              <WhatsAppIcon className="w-4 h-4" />
              WhatsApp: {formatWhatsAppDisplay(businessNumber)}
            </a>
            <a href="mailto:support@bucketlistt.com">support@bucketlistt.com</a>
          </div>

          <div>
            <h4>All 9 Destinations</h4>
            <button
              type="button"
              onClick={() => askReceptionist('What bungee heights, zipline, paramotoring, yoga, and bike rentals do you have in Rishikesh?')}
            >
              Rishikesh (160) &amp; Tehri (12)
            </button>
            <button
              type="button"
              onClick={() => askReceptionist('What adventure activities and prices are available in Mussoorie and Kanatal?')}
            >
              Mussoorie &amp; Kanatal (34)
            </button>
            <button
              type="button"
              onClick={() => askReceptionist('What experiences and prices are available in Jaipur, Ranthambore, and Jawai?')}
            >
              Jaipur (32) &amp; Mount Abu (2)
            </button>
            <button
              type="button"
              onClick={() => askReceptionist('What bungee jumping locations and prices are in Goa, Manali, Jim Corbett, and Bir Billing?')}
            >
              Jim Corbett, Goa, Manali &amp; Bir Billing
            </button>
          </div>

          <div>
            <h4>AI &amp; Safety</h4>
            <button type="button" onClick={() => scrollCustomerSection('#receptionist')}>
              AI Receptionist
            </button>
            <button type="button" onClick={() => scrollCustomerSection('#faq')}>
              Safety Screening Rules
            </button>
            <button type="button" onClick={() => scrollCustomerSection('#route')}>
              River Route Map
            </button>
            <button type="button" onClick={() => scrollCustomerSection('#calendar')}>
              Field Stories &amp; Calendar
            </button>
          </div>

          <div>
            <h4>Operator</h4>
            <button type="button" onClick={() => onSwitchView('owner')}>
              Owner Console
            </button>
            <button type="button" onClick={() => onSwitchView('owner')}>
              Knowledge-Gap Approvals
            </button>
            <button type="button" onClick={() => onSwitchView('owner')}>
              Claim Verifier
            </button>
            <button type="button" onClick={() => onSwitchView('owner')}>
              Illustrative Impact Calculator
            </button>
          </div>
        </div>

        <div className="ftr-base">
          <span>
            © 2026 OkGhumo · Ganga Rapids Adventure Co. (Concept Demo) · Rishikesh, Uttarakhand
          </span>
          <span>
            <a
              href="#expeditions"
              className="link-u"
              onClick={(event) => {
                event.preventDefault();
                scrollCustomerSection('#expeditions');
              }}
            >
              Expeditions
            </a>
            {'  ·  '}
            <a
              href="#departures"
              className="link-u"
              onClick={(event) => {
                event.preventDefault();
                scrollCustomerSection('#departures');
              }}
            >
              Saturday Schedule
            </a>
          </span>
        </div>

        <div className="ftr-word" aria-hidden="true">
          okghumo
        </div>
      </div>
    </footer>
  );
}
