import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useIsStaff } from '../hooks/useIsStaff';

const Header: React.FC = () => {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSticky, setIsSticky] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const { user, isAuthenticated, logout } = useAuth();
  const isStaff = useIsStaff();
  const { cart } = useCart();

  const [headerHeight, setHeaderHeight] = useState(0);

  // Re-measure so the sticky spacer stays correct after the header changes
  // height — login/logout swaps the nav, the cart badge appears, or the device
  // rotates. Measuring once on mount left a stale gap/jump.
  useEffect(() => {
    const measure = () => {
      const header = document.getElementById('site-header');
      if (header) {
        setHeaderHeight(header.offsetHeight);
        // Lets sticky panels (the Fill Now and LLC previews) sit below the fixed header.
        document.documentElement.style.setProperty('--site-header-h', `${header.offsetHeight}px`);
      }
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [isAuthenticated, cart.itemCount]);

  useEffect(() => {
    const handleScroll = () => {
      setIsSticky(window.scrollY > 100);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const toggleMobileMenu = () => {
    setIsMobileMenuOpen(!isMobileMenuOpen);
    document.body.classList.toggle('overflow-none');
    document.body.classList.toggle('is_mobile_menu');
  };

  const closeMobileMenu = () => {
    setIsMobileMenuOpen(false);
    document.body.classList.remove('overflow-none', 'is_mobile_menu');
  };

  return (
    <>
      {/* Spacer to prevent content jump when header becomes fixed */}
      {isSticky && <div style={{ height: headerHeight }} />}
      <header id="site-header" className={`site-header header py-2 py-md-3 ${isSticky ? 'sticky' : ''}`}>
        <div className="container">
          <div id="logo_and_menu" className="d-flex justify-content-between align-items-center">
            <div className="d-flex align-items-center">
              <span id="show_mobile_menu" className="mobile_menu_toggle" onClick={toggleMobileMenu}>
                <img src="/img/mobile_menu.svg" alt="Menu" />
              </span>
              <Link to="/" className="site-logo" style={{ marginRight: '30px' }}>
                <img src="/img/logo-black-shield.png" alt="GeauxPlans" style={{ height: '40px' }} />
              </Link>
              <div id="place_for_menu">
                <nav id="header_navigation" className="header_navigation">
                  <ul className="primary-menu list-reset d-none d-lg-block">
                    {/* Marketing nav is hidden once signed in so the account
                        experience stays focused on the customer's own plans. */}
                    {!isAuthenticated && (
                    <>
                    {/* Estate Planning Mega Menu */}
                    <li className="menu-item menu-item-has-children gp_mega_menu">
                      <Link to="/estate-planning">Estate Planning</Link>
                      <ul className="sub-menu estate-planning-mega">
                        <li className="mega-col mega-col-left">
                          <Link to="/estate-planning" className="mega-title">Louisiana Estate Planning Made Easy &amp; Affordable</Link>
                          <p className="mega-description">Take the quiz and find out which Estate Plan is best for you.</p>
                          <Link to="/estate-planning" className="mega-cta">Take the quiz &rarr;</Link>
                        </li>
                        <li className="mega-col mega-col-right">
                          <ul className="plans-list">
                            <li>
                              <span className="plan-price">From $99</span>
                              <Link to="/power-of-attorney-plan" className="plan-name">Power of Attorney Plan</Link>
                              <p className="plan-desc">For your college student or aging parent</p>
                            </li>
                            <li>
                              <span className="plan-price">From $199</span>
                              <Link to="/will-based-estate-plan" className="plan-name">Will-Based Estate Plan</Link>
                              <p className="plan-desc">To control your legacy and provide for minor children</p>
                            </li>
                            <li>
                              <span className="plan-price">From $399</span>
                              <Link to="/trust-based-estate-plan" className="plan-name">Trust-Based Estate Plan</Link>
                              <p className="plan-desc">To avoid probate and provide for minor children</p>
                            </li>
                            <li>
                              <span className="plan-price">$9.99/month</span>
                              <Link to="/legal-edge-plan" className="plan-name">Legal Edge Plan</Link>
                              <p className="plan-desc">Premium membership with benefits</p>
                            </li>
                          </ul>
                          <Link to="/estate-planning" className="view-all-plans">View All Plans <span>&#9662;</span></Link>
                        </li>
                      </ul>
                    </li>
                    {/* Business Planning Mega Menu */}
                    <li className="menu-item menu-item-has-children gp_mega_menu gpx_mega_menu_one_line">
                      <Link to="/start-business-llc">Business Planning</Link>
                      <ul className="sub-menu">
                        <li>
                          <Link to="/start-business-llc">Start an LLC</Link>
                          <p className="description">Find out if an LLC is right for you – enter your preferred business name to get started <span>From $89</span></p>
                        </li>
                        <li>
                          <Link to="/operating-agreement-llc">Operating Agreement for LLC</Link>
                          <p className="description">Document that outlines the ownership and member duties of your LLC <span>From $149</span></p>
                        </li>
                      </ul>
                    </li>
                    {/* Learn Dropdown */}
                    <li className="menu-item menu-item-has-children">
                      <Link to="/learn">Learn</Link>
                      <ul className="sub-menu">
                        <li><Link to="/category/estate-planning-articles">Estate Planning</Link></li>
                        <li><Link to="/category/business-planning-articles">Business Planning</Link></li>
                        <li><Link to="/register-for-webinar">Free Webinar</Link></li>
                      </ul>
                    </li>
                    {/* Fill Now Dropdown: fill in a plan's documents first, pay at the end */}
                    <li className="menu-item menu-item-has-children">
                      <Link to="/llc/louisiana">Fill Now</Link>
                      <ul className="sub-menu">
                        <li><Link to="/llc/louisiana">Business (LLC)</Link></li>
                        <li><Link to="/fill-now/power-of-attorney">Power of Attorney</Link></li>
                        <li><Link to="/fill-now/will">Will</Link></li>
                        <li><Link to="/fill-now/trust">Living Trust</Link></li>
                      </ul>
                    </li>
                    </>
                    )}
                  </ul>
                </nav>
              </div>
            </div>
            <div className="d-flex align-items-center">
              {/*
                Only rendered when there is something in the cart. An always-on
                empty cart icon is noise on a site where most visitors are
                reading articles, but a customer who has added a plan needs a
                way back to it from any page.
              */}
              {cart.itemCount > 0 && (
                <Link to="/cart" className="header-cart-link" aria-label={`Cart, ${cart.itemCount} item${cart.itemCount === 1 ? '' : 's'}`}>
                  Cart <span className="header-cart-count">{cart.itemCount}</span>
                </Link>
              )}
              {!isAuthenticated ? (
                <div id="place_for_my_account" className="d-flex align-items-center">
                  <p className="mb-0">
                    <Link to="/my-account" className="btn btn_geaux" style={{ marginLeft: '20px' }}>
                      <span><span className="d-none d-sm-inline">My </span>Account</span>
                    </Link>
                  </p>
                </div>
              ) : (
                <ul id="gpx_loggedin_menu">
                  <li className={accountMenuOpen ? 'open' : ''}>
                    {/* Click-toggle (not :hover) so it opens on touch; the old
                        `<Link to="#">` did nothing on a phone and left a # in
                        the URL. */}
                    <button
                      type="button"
                      className="gpx_account_trigger d-flex align-items-center"
                      aria-expanded={accountMenuOpen}
                      aria-label="Account menu"
                      onClick={() => setAccountMenuOpen((o) => !o)}
                    >
                      <img src="/img/account.svg" alt="" />
                      <span className="d-none d-sm-inline">{user?.firstName || user?.email}</span>
                    </button>
                    <ul
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('a, button')) setAccountMenuOpen(false);
                      }}
                    >
                      {isStaff && <li><Link to="/my-account/admin">Admin</Link></li>}
                      <li><Link to="/my-account">Dashboard</Link></li>
                      <li><Link to="/my-account/my-estate-planning">Estate Plan</Link></li>
                      <li><Link to="/my-account/edit-account">Edit Profile</Link></li>
                      <li><Link to="/my-account/orders">View Orders</Link></li>
                      <li>
                        <p className="mb-2"><strong>Need Help or Advice?</strong></p>
                        <strong>Call us:</strong><br />
                        +1 (855) 213-6300<br />
                        M-F, 8am-5pm CST
                        <br /><br />
                        <button onClick={logout} className="btn btn_geaux" style={{ width: '100%' }}>Logout</button>
                      </li>
                    </ul>
                  </li>
                </ul>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Site Overflow */}
      <div id="site-oveflow" className="close_mobile_menu" onClick={closeMobileMenu} />

      {/* Mobile Sidenav */}
      <div id="sidenav" className="sidenav p-0">
        <div style={{ position: 'relative' }}>
          <div className="p-2 px-3 canvas_brand d-flex justify-content-between align-items-center" style={{ background: '#fff', top: 0, left: 0, position: 'sticky', borderBottom: '1px solid #eaeaea' }}>
            <Link to="/" onClick={closeMobileMenu}>
              <img src="/img/logo-black-shield.png" alt="GeauxPlans" style={{ height: '40px' }} />
            </Link>
            <div className="close_mobile_menu" onClick={closeMobileMenu}>
              <img src="/img/mobile_menu_close.svg" alt="Close" />
            </div>
          </div>
          <div id="place_for_mobile_menu" className="py-2 px-3">
            <ul className="primary-menu-mobile list-reset">
              {!isAuthenticated && (
              <>
              <li className="menu-item menu-item-has-children">
                <Link to="/estate-planning" onClick={closeMobileMenu}>Estate Planning</Link>
                <ul className="sub-menu">
                  <li><Link to="/power-of-attorney-plan" onClick={closeMobileMenu}>Power of Attorney Plan</Link></li>
                  <li><Link to="/will-based-estate-plan" onClick={closeMobileMenu}>Will-Based Estate Plan</Link></li>
                  <li><Link to="/trust-based-estate-plan" onClick={closeMobileMenu}>Trust-Based Estate Plan</Link></li>
                  <li><Link to="/legal-edge-plan" onClick={closeMobileMenu}>Legal Edge Plan</Link></li>
                </ul>
              </li>
              <li className="menu-item menu-item-has-children">
                <Link to="/start-business-llc" onClick={closeMobileMenu}>Business Planning</Link>
                <ul className="sub-menu">
                  <li><Link to="/start-business-llc" onClick={closeMobileMenu}>Start an LLC</Link></li>
                  <li><Link to="/operating-agreement-llc" onClick={closeMobileMenu}>Operating Agreement for LLC</Link></li>
                </ul>
              </li>
              <li className="menu-item menu-item-has-children">
                <Link to="/learn" onClick={closeMobileMenu}>Learn</Link>
                <ul className="sub-menu">
                  <li><Link to="/category/estate-planning-articles" onClick={closeMobileMenu}>Estate Planning</Link></li>
                  <li><Link to="/category/business-planning-articles" onClick={closeMobileMenu}>Business Planning</Link></li>
                  <li><Link to="/register-for-webinar" onClick={closeMobileMenu}>Free Webinar</Link></li>
                </ul>
              </li>
              <li className="menu-item menu-item-has-children">
                <Link to="/llc/louisiana" onClick={closeMobileMenu}>Fill Now</Link>
                <ul className="sub-menu">
                  <li><Link to="/llc/louisiana" onClick={closeMobileMenu}>Business (LLC)</Link></li>
                  <li><Link to="/fill-now/power-of-attorney" onClick={closeMobileMenu}>Power of Attorney</Link></li>
                  <li><Link to="/fill-now/will" onClick={closeMobileMenu}>Will</Link></li>
                  <li><Link to="/fill-now/trust" onClick={closeMobileMenu}>Living Trust</Link></li>
                </ul>
              </li>
              </>
              )}
              {isAuthenticated ? (
                <>
                  {isStaff && <li><Link to="/my-account/admin" onClick={closeMobileMenu}>Admin</Link></li>}
                  <li><Link to="/my-account" onClick={closeMobileMenu}>Dashboard</Link></li>
                  <li><Link to="/my-account/my-estate-planning" onClick={closeMobileMenu}>Estate Plan</Link></li>
                  <li><Link to="/my-account/business-planning" onClick={closeMobileMenu}>My Companies</Link></li>
                  <li><Link to="/my-account/orders" onClick={closeMobileMenu}>View Orders</Link></li>
                  <li><Link to="/my-account/edit-account" onClick={closeMobileMenu}>Edit Profile</Link></li>
                  <li>
                    <button
                      onClick={() => { logout(); closeMobileMenu(); }}
                      className="btn btn_geaux"
                      style={{ width: '100%', marginTop: '10px' }}
                    >
                      Logout
                    </button>
                  </li>
                </>
              ) : (
                <li><Link to="/my-account" onClick={closeMobileMenu}>My Account</Link></li>
              )}
            </ul>
          </div>
        </div>
      </div>
    </>
  );
};

export default Header;
