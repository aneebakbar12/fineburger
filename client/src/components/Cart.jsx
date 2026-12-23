import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { createOrder, isStoreOpen } from '../services/firebase';
import {
    isNotificationSupported,
    getNotificationPermission,
    requestNotificationPermission,
    showPushNotification
} from '../services/notificationService';
import LocationPicker from './LocationPicker';
import AuthModal from './AuthModal';
import { useStaffMode } from '../contexts/StaffModeContext';
import { validateCouponCode } from '../utils/discountUtils';
import '../styles/Cart.css';

// Parse price increments from variation strings, e.g. "Large 13 inch (+Rs. 450)"
export const getItemUnitPrice = (item) => {
    let basePrice = Number(item.basePrice !== undefined ? item.basePrice : item.price) || 0;
    if (item.selectedVariations && typeof item.selectedVariations === 'object') {
        Object.values(item.selectedVariations).forEach(val => {
            if (typeof val === 'string') {
                const match = val.match(/\(\s*\+\s*(?:Rs\.?|PKR)?\s*([0-9]+)\s*\)/i);
                if (match && match[1]) {
                    basePrice += Number(match[1]);
                }
            }
        });
        return basePrice;
    }
    return Number(item.price) || 0;
};

export const getItemOriginalUnitPrice = (item) => {
    if (item.originalUnitPrice !== undefined) {
        return Number(item.originalUnitPrice) || 0;
    }
    let basePrice = Number(item.originalPrice !== undefined ? item.originalPrice : item.price) || 0;
    if (item.selectedVariations && typeof item.selectedVariations === 'object') {
        Object.values(item.selectedVariations).forEach(val => {
            if (typeof val === 'string') {
                const match = val.match(/\(\s*\+\s*(?:Rs\.?|PKR)?\s*([0-9]+)\s*\)/i);
                if (match && match[1]) {
                    basePrice += Number(match[1]);
                }
            }
        });
        return basePrice;
    }
    return basePrice;
};

const Cart = ({
    isOpen,
    onClose,
    cartItems,
    items,
    onUpdateQuantity,
    onRemoveItem,
    user,
    onClearCart,
    storeSettings,
    discounts = []
}) => {
    const navigate = useNavigate();
    const { isStaffMode } = useStaffMode();
    const activeCartItems = cartItems || items || [];
    const storeOpen = storeSettings ? isStoreOpen(storeSettings) : true;

    const [isCheckout, setIsCheckout] = useState(false);
    const [authChoice, setAuthChoice] = useState(false);
    const [customerDetails, setCustomerDetails] = useState({
        name: '',
        phone: '',
        address: '',
        location: null,
        tableNumber: '',
        orderTaker: ''
    });
    const [orderType, setOrderType] = useState('Delivery'); // 'Delivery', 'Takeaway', 'Dine-in'
    const [loading, setLoading] = useState(false);
    const [orderSuccess, setOrderSuccess] = useState(false);
    const [confirmedOrder, setConfirmedOrder] = useState(null);
    const [showMap, setShowMap] = useState(false);
    const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
    const [notificationPermission, setNotificationPermission] = useState(getNotificationPermission());

    // Promo code voucher state
    const [couponCodeInput, setCouponCodeInput] = useState('');
    const [appliedCoupon, setAppliedCoupon] = useState(null);
    const [couponError, setCouponError] = useState('');
    const [couponSuccess, setCouponSuccess] = useState('');

    // Lock body scroll when cart is open (essential for mobile bottom sheet)
    useEffect(() => {
        if (isOpen) {
            document.body.style.overflow = 'hidden';
        } else {
            document.body.style.overflow = '';
        }
        return () => {
            document.body.style.overflow = '';
        };
    }, [isOpen]);

    // Reset checkout/auth state when cart closes so next open starts at item list
    useEffect(() => {
        if (!isOpen) {
            setIsCheckout(false);
            setAuthChoice(false);
        }
    }, [isOpen]);

    // Close on Escape key
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'Escape' && isOpen) {
                handleClose();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isOpen, isCheckout, authChoice]);

    // Auto-fill user details ONLY for personal customer orders (never in staff POS mode)
    useEffect(() => {
        if (user && isCheckout && !isStaffMode) {
            setCustomerDetails(prev => ({
                ...prev,
                name: user.displayName || prev.name || ''
            }));
        }
    }, [user, isCheckout, isStaffMode]);

    // Set default order type based on staff mode
    useEffect(() => {
        if (isStaffMode) {
            setOrderType('Dine-in');
        } else {
            setOrderType('Delivery');
        }
    }, [isStaffMode]);

    // Clean up incompatible fields when changing order type
    const handleOrderTypeChange = (type) => {
        setOrderType(type);
        setCustomerDetails(prev => {
            const next = { ...prev };
            if (type === 'Dine-in') {
                next.address = '';
                next.location = null;
                if (isStaffMode) {
                    next.name = '';
                    next.phone = '';
                }
            } else if (type === 'Takeaway') {
                next.tableNumber = '';
                next.address = '';
                next.location = null;
            } else if (type === 'Delivery') {
                next.tableNumber = '';
            }
            return next;
        });
    };

    const calculateGrossSubtotal = () => {
        return activeCartItems.reduce((total, item) => total + (getItemOriginalUnitPrice(item) * item.quantity), 0);
    };

    const calculateMenuSubtotal = () => {
        return activeCartItems.reduce((total, item) => total + (getItemUnitPrice(item) * item.quantity), 0);
    };

    const grossSubtotal = calculateGrossSubtotal();
    const menuDiscountedSubtotal = calculateMenuSubtotal();

    // Dynamically calculate coupon discount based on current cart subtotal
    const couponDiscountAmount = appliedCoupon ? (() => {
        const valRes = validateCouponCode(appliedCoupon.code, menuDiscountedSubtotal, discounts);
        return valRes.isValid ? valRes.discountAmount : 0;
    })() : 0;

    const netSubtotal = Math.max(0, menuDiscountedSubtotal - couponDiscountAmount);
    const totalDiscountSavings = Math.max(0, grossSubtotal - menuDiscountedSubtotal) + couponDiscountAmount;

    const parsedDeliveryFee = Number(storeSettings?.deliveryFee);
    const deliveryFee = orderType === 'Delivery'
        ? (storeSettings?.deliveryFee !== undefined && storeSettings?.deliveryFee !== null && storeSettings?.deliveryFee !== '' && !isNaN(parsedDeliveryFee)
            ? parsedDeliveryFee
            : 120)
        : 0;

    const calculateTotal = () => {
        return netSubtotal + deliveryFee;
    };

    const handleApplyCoupon = (e) => {
        if (e) e.preventDefault();
        setCouponError('');
        setCouponSuccess('');
        const res = validateCouponCode(couponCodeInput, menuDiscountedSubtotal, discounts);
        if (res.isValid) {
            setAppliedCoupon({
                code: res.coupon.code,
                discountAmount: res.discountAmount,
                title: res.coupon.title
            });
            setCouponSuccess(res.message);
        } else {
            setAppliedCoupon(null);
            setCouponError(res.message);
        }
    };

    const handleRemoveCoupon = () => {
        setAppliedCoupon(null);
        setCouponCodeInput('');
        setCouponError('');
        setCouponSuccess('');
    };

    const handleInputChange = (e) => {
        setCustomerDetails({
            ...customerDetails,
            [e.target.name]: e.target.value
        });
    };

    const handleAddressSelect = (address, latlng) => {
        setCustomerDetails(prev => ({
            ...prev,
            address: address,
            location: { lat: latlng.lat, lng: latlng.lng }
        }));
    };

    const handleProceedToCheckout = () => {
        if (!isStaffMode && !storeOpen) {
            alert('Fine Burger is currently closed. Online orders cannot be placed at this time.');
            return;
        }
        if (user || isStaffMode) {
            setIsCheckout(true);
            setAuthChoice(false);
        } else {
            setAuthChoice(true);
            setIsCheckout(false);
        }
    };

    const handleGuestCheckout = () => {
        setAuthChoice(false);
        setIsCheckout(true);
    };

    const handlePlaceOrder = async (e) => {
        e.preventDefault();

        if (!isStaffMode && !storeOpen) {
            alert('Fine Burger is currently closed. Online orders cannot be placed at this time.');
            return;
        }

        // Validation based on mode and order type
        if (isStaffMode) {
            if (orderType === 'Dine-in' && !customerDetails.tableNumber?.trim()) {
                alert('Please enter the Table Number for Dine-in.');
                return;
            }
            if (orderType === 'Takeaway' && !customerDetails.name?.trim()) {
                alert('Please enter the Customer Name for Takeaway.');
                return;
            }
        } else {
            // Customer full name validation (no whitespace bypass)
            if (!customerDetails.name?.trim()) {
                alert('Please enter your full name.');
                return;
            }

            // Online customer orders require valid phone number
            const cleanPhone = (customerDetails.phone || '').replace(/[\s\-()]/g, '');
            const pakistaniRegex = /^(\+92|92|0)?3[0-9]{9}$/;
            const generalRegex = /^\+?[0-9]{10,14}$/;
            if (!pakistaniRegex.test(cleanPhone) && !generalRegex.test(cleanPhone)) {
                alert('Please enter a valid Pakistani phone number (e.g. 0300 1234567 or +92 300 1234567)');
                return;
            }

            if (orderType === 'Dine-in' && !customerDetails.tableNumber?.trim()) {
                alert('Please enter your table number for Dine-in orders.');
                return;
            }

            if (orderType === 'Delivery' && !customerDetails.address?.trim()) {
                alert('Please enter your complete delivery address.');
                return;
            }
        }

        setLoading(true);

        const finalTotal = calculateTotal();

        const orderItems = activeCartItems.map(item => ({
            ...item,
            unitPrice: getItemUnitPrice(item),
            originalUnitPrice: getItemOriginalUnitPrice(item),
            itemTotal: getItemUnitPrice(item) * item.quantity,
            hasDiscount: Boolean(item.hasDiscount)
        }));

        // Clean customer details object according to fulfillment type
        const cleanCustomer = {
            name: customerDetails.name?.trim() || '',
            phone: customerDetails.phone?.trim() || '',
            address: orderType === 'Delivery' ? customerDetails.address?.trim() : '',
            location: orderType === 'Delivery' ? customerDetails.location : null,
            tableNumber: orderType === 'Dine-in' ? customerDetails.tableNumber?.trim() : '',
            orderTaker: customerDetails.orderTaker?.trim() || ''
        };

        const orderData = {
            customer: cleanCustomer,
            orderTaker: customerDetails.orderTaker?.trim() || '',
            items: orderItems,
            subtotal: grossSubtotal > netSubtotal ? grossSubtotal : netSubtotal,
            discount: totalDiscountSavings,
            couponCode: appliedCoupon ? appliedCoupon.code : null,
            deliveryFee: deliveryFee,
            total: finalTotal,
            paymentMethod: orderType === 'Delivery' ? 'COD' : 'Cash',
            orderType: orderType,
            // In POS mode, do not bind the cashier's private userId to in-store customer orders
            userId: (!isStaffMode && user) ? user.uid : null,
            placedByStaff: isStaffMode
        };

        const result = await createOrder(orderData);

        if (result.success) {
            const ref = result.orderReference || `FB-${result.orderId.substring(0, 5).toUpperCase()}`;
            const confirmed = {
                orderId: result.orderId,
                orderReference: ref,
                subtotal: grossSubtotal > netSubtotal ? grossSubtotal : netSubtotal,
                discount: totalDiscountSavings,
                couponCode: appliedCoupon ? appliedCoupon.code : null,
                deliveryFee: deliveryFee,
                total: finalTotal,
                items: [...orderItems],
                customer: { ...cleanCustomer },
                orderType: orderType
            };
            setConfirmedOrder(confirmed);
            setOrderSuccess(true);
            if (onClearCart) onClearCart();

            // Save device-local POS order record so waiters can edit this tablet's active orders (with Owner Code)
            if (isStaffMode) {
                const posRecord = {
                    orderId: result.orderId,
                    orderReference: ref,
                    orderType: orderType,
                    tableNumber: cleanCustomer.tableNumber || '',
                    customerName: cleanCustomer.name || '',
                    orderTaker: cleanCustomer.orderTaker || '',
                    total: finalTotal,
                    placedAt: Date.now()
                };
                try {
                    const existingPos = JSON.parse(localStorage.getItem('fb_pos_orders') || '[]');
                    const filteredPos = existingPos.filter(o => o.orderId !== result.orderId);
                    filteredPos.unshift(posRecord);
                    localStorage.setItem('fb_pos_orders', JSON.stringify(filteredPos.slice(0, 30)));
                } catch (_) {}
            }

            // Write to guest history only for online customers (not staff POS counter orders)
            if (!isStaffMode) {
                const orderRecord = {
                    orderId: result.orderId,
                    orderReference: ref,
                    total: finalTotal,
                    orderType: orderType,
                    itemCount: activeCartItems.reduce((s, i) => s + i.quantity, 0),
                    itemsSummary: activeCartItems.map(i => `${i.quantity}x ${i.name}`).join(', '),
                    items: [...orderItems],
                    customer: { ...cleanCustomer },
                    placedAt: Date.now()
                };

                try {
                    const existing = JSON.parse(localStorage.getItem('fb_recent_orders') || '[]');
                    const filtered = existing.filter(o => o.orderId !== result.orderId);
                    filtered.unshift(orderRecord);
                    const trimmed = filtered.slice(0, 10);
                    localStorage.setItem('fb_recent_orders', JSON.stringify(trimmed));
                    localStorage.setItem('fb_guest_orders', JSON.stringify(trimmed));
                } catch (_) {}
            }
        } else {
            alert('Failed to place order: ' + result.error);
        }
        setLoading(false);
    };

    const handleDismissSuccess = () => {
        setOrderSuccess(false);
        setConfirmedOrder(null);
        setIsCheckout(false);
        setAuthChoice(false);
        setCustomerDetails({ name: '', phone: '', address: '', location: null, tableNumber: '', orderTaker: '' });
        onClose();
    };

    const handleTrackOrder = () => {
        if (confirmedOrder?.orderId) {
            const id = confirmedOrder.orderId;
            handleDismissSuccess();
            navigate(`/track-order/${id}`);
        }
    };

    const handleEnableNotifications = async () => {
        const granted = await requestNotificationPermission();
        setNotificationPermission(granted ? 'granted' : 'denied');
        if (granted && confirmedOrder) {
            showPushNotification('🔔 Notifications Active!', {
                body: `We'll alert you when order #${confirmedOrder.orderReference} updates!`
            });
        }
    };

    const handleShareWhatsApp = () => {
        if (!confirmedOrder) return;

        const itemsList = confirmedOrder.items
            .map(i => {
                const itemTotal = `Rs. ${(i.unitPrice || i.price) * i.quantity}`;
                const nameStr = `${i.quantity}x ${i.name}`.slice(0, 22);
                return `• ${nameStr.padEnd(22, ' ')} ${itemTotal}`;
            })
            .join('\n');

        let destInfo = '';
        if (confirmedOrder.orderType === 'Delivery') {
            destInfo = `Address   : ${confirmedOrder.customer?.address || 'N/A'}`;
        } else if (confirmedOrder.orderType === 'Dine-in') {
            destInfo = `Table     : #${confirmedOrder.customer?.tableNumber || 'N/A'}`;
        }

        const trackUrl = `${window.location.origin}/track-order/${confirmedOrder.orderId}`;
        const waRecipient = '923251842184';

        const msg = encodeURIComponent(
`🍔 *FINE BURGER & FAST FOOD*
📍 _Main G.T. Road, Baghbanpura, Lahore_
📞 _Tel: 042-36840007 • WA: 0325-1842184_

\`\`\`
==============================
      ORDER RECEIPT
==============================
Order Ref : #${confirmedOrder.orderReference}
Order Type: ${confirmedOrder.orderType}
${destInfo ? `${destInfo}\n` : ''}------------------------------
ITEMS:
${itemsList}
------------------------------
Subtotal  : Rs. ${confirmedOrder.subtotal || confirmedOrder.total}
${confirmedOrder.deliveryFee ? `Delivery  : Rs. ${confirmedOrder.deliveryFee}\n` : ''}TOTAL     : Rs. ${confirmedOrder.total}
Payment   : Cash on Delivery
==============================
CUSTOMER:
Name  : ${confirmedOrder.customer?.name || (confirmedOrder.orderType === 'Dine-in' ? `Table #${confirmedOrder.customer?.tableNumber || ''}` : 'Guest')}
Phone : ${confirmedOrder.customer?.phone || 'N/A'}
==============================
\`\`\`

🔗 *Track Live Order Status:*
${trackUrl}`
        );

        window.open(`https://wa.me/${waRecipient}?text=${msg}`, '_blank');
    };

    if (!isOpen) return null;

    if (orderSuccess && confirmedOrder) {
        return (
            <>
                <div className="cart-backdrop" onClick={handleDismissSuccess}></div>
                <div className={`cart-sidebar ${isOpen ? 'open' : ''}`}>
                    <div className="bottom-sheet-handle" aria-hidden="true"></div>
                    <div className="cart-header">
                        <h2 className="cart-title">Order Receipt</h2>
                        <button className="cart-close" onClick={handleDismissSuccess} aria-label="Close">
                            ✕
                        </button>
                    </div>
                    <div className="cart-body" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', padding: 'var(--spacing-lg)' }}>
                        <div style={{ color: '#10B981', marginBottom: 'var(--spacing-md)' }}>
                            <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                                <polyline points="22 4 12 14.01 9 11.01" />
                            </svg>
                        </div>
                        <h2 style={{ color: 'var(--color-white)', fontSize: 'var(--font-size-2xl)', marginBottom: 'var(--spacing-xs)' }}>
                            {isStaffMode
                                ? (confirmedOrder.orderType === 'Dine-in' ? 'Table Order Sent to Kitchen!' : 'Takeaway Order Sent to Kitchen!')
                                : 'Order Confirmed!'}
                        </h2>

                        <div style={{
                            margin: 'var(--spacing-md) 0',
                            padding: 'var(--spacing-md)',
                            backgroundColor: 'rgba(255, 180, 0, 0.1)',
                            border: '1px solid var(--color-accent)',
                            borderRadius: 'var(--radius-md)',
                            width: '100%'
                        }}>
                            <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: '1px' }}>
                                Order Reference
                            </div>
                            <div style={{ fontSize: 'var(--font-size-2xl)', color: 'var(--color-accent)', fontWeight: 'bold', marginTop: '4px' }}>
                                #{confirmedOrder.orderReference}
                            </div>
                        </div>

                        <div style={{ width: '100%', backgroundColor: 'var(--color-surface)', borderRadius: 'var(--radius-md)', padding: 'var(--spacing-md)', marginBottom: 'var(--spacing-md)', textAlign: 'left', border: '1px solid var(--color-light-gray)' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}>
                                <span>Type:</span>
                                <strong style={{ color: 'var(--color-white)' }}>{confirmedOrder.orderType}</strong>
                            </div>

                            {/* Show customer name when provided */}
                            {confirmedOrder.customer?.name && (
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}>
                                    <span>Customer:</span>
                                    <strong style={{ color: 'var(--color-white)' }}>{confirmedOrder.customer.name}</strong>
                                </div>
                            )}

                            {/* Table Number for Dine-in */}
                            {confirmedOrder.orderType === 'Dine-in' && confirmedOrder.customer?.tableNumber && (
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}>
                                    <span>Table:</span>
                                    <strong style={{ color: 'var(--color-white)' }}>Table #{confirmedOrder.customer.tableNumber}</strong>
                                </div>
                            )}

                            {/* Order Taker / Waiter */}
                            {(confirmedOrder.orderTaker || confirmedOrder.customer?.orderTaker) && (
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}>
                                    <span>Order Taker:</span>
                                    <strong style={{ color: '#10b981' }}>{confirmedOrder.orderTaker || confirmedOrder.customer?.orderTaker}</strong>
                                </div>
                            )}

                            {/* Delivery Address */}
                            {confirmedOrder.orderType === 'Delivery' && confirmedOrder.customer?.address && (
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}>
                                    <span>Address:</span>
                                    <strong style={{ color: 'var(--color-white)', maxWidth: '65%', textAlign: 'right', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {confirmedOrder.customer.address}
                                    </strong>
                                </div>
                            )}

                            {confirmedOrder.discount > 0 && (
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', color: '#10b981', fontSize: 'var(--font-size-sm)', fontWeight: 600 }}>
                                    <span>Promotional Discount:</span>
                                    <span>-Rs. {confirmedOrder.discount}</span>
                                </div>
                            )}

                            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8px', paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.1)', color: 'var(--color-white)', fontWeight: 600 }}>
                                <span>Total Amount:</span>
                                <span style={{ color: 'var(--color-accent)' }}>Rs. {confirmedOrder.total}</span>
                            </div>
                        </div>

                        <p style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)', marginBottom: 'var(--spacing-lg)' }}>
                            {isStaffMode
                                ? 'Kitchen staff has been notified.'
                                : 'Save your reference number to track live status.'}
                        </p>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', width: '100%' }}>
                            <button
                                className="btn btn-primary"
                                onClick={handleTrackOrder}
                                style={{ width: '100%', padding: '12px', fontSize: 'var(--font-size-base)', cursor: 'pointer' }}
                            >
                                Track Live Order ➔
                            </button>

                            {isNotificationSupported() && notificationPermission !== 'granted' && (
                                <button
                                    onClick={handleEnableNotifications}
                                    style={{
                                        width: '100%',
                                        padding: '10px',
                                        fontSize: 'var(--font-size-sm)',
                                        cursor: 'pointer',
                                        backgroundColor: 'rgba(255, 180, 0, 0.12)',
                                        border: '1px dashed var(--color-accent)',
                                        color: 'var(--color-accent)',
                                        borderRadius: 'var(--radius-md)',
                                        fontWeight: 600,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '6px'
                                    }}
                                >
                                    <span>🔔</span> Alert Me on Order Progress
                                </button>
                            )}

                            <button
                                onClick={handleShareWhatsApp}
                                style={{
                                    width: '100%',
                                    padding: '10px',
                                    fontSize: 'var(--font-size-sm)',
                                    cursor: 'pointer',
                                    backgroundColor: '#25D366',
                                    color: 'white',
                                    border: 'none',
                                    borderRadius: 'var(--radius-md)',
                                    fontWeight: 600,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '6px'
                                }}
                            >
                                <span>📱</span> Send Receipt to Restaurant WhatsApp
                            </button>

                            <button
                                onClick={handleDismissSuccess}
                                style={{
                                    width: '100%',
                                    padding: '8px',
                                    fontSize: 'var(--font-size-sm)',
                                    cursor: 'pointer',
                                    backgroundColor: 'transparent',
                                    color: 'var(--color-text-secondary)',
                                    border: 'none'
                                }}
                            >
                                Done (Dismiss)
                            </button>
                        </div>
                    </div>
                </div>
            </>
        );
    }

    const handleClose = () => {
        if (isCheckout || authChoice) {
            setIsCheckout(false);
            setAuthChoice(false);
        } else {
            onClose();
        }
    };

    const renderPromoBox = () => (
        <div style={{
            backgroundColor: 'rgba(255, 255, 255, 0.04)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            borderRadius: '12px',
            padding: '12px 14px',
            marginBottom: '14px'
        }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--color-accent, #FFB400)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span>🎟️</span>
                    <span>Have a Promo Voucher?</span>
                </span>
                {appliedCoupon && (
                    <span style={{ fontSize: '12px', color: '#10b981', fontWeight: 700 }}>
                        ✓ Applied
                    </span>
                )}
            </div>

            {appliedCoupon ? (
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    backgroundColor: 'rgba(16, 185, 129, 0.12)',
                    border: '1px solid rgba(16, 185, 129, 0.3)',
                    borderRadius: '8px',
                    padding: '8px 12px',
                    minHeight: '48px'
                }}>
                    <div>
                        <span style={{ fontWeight: 800, color: '#10b981', fontSize: '14px', letterSpacing: '0.5px' }}>
                            {appliedCoupon.code}
                        </span>
                        <span style={{ color: 'var(--color-text-secondary)', fontSize: '12px', marginLeft: '6px' }}>
                            (-Rs. {couponDiscountAmount})
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={handleRemoveCoupon}
                        style={{
                            background: 'rgba(239, 68, 68, 0.15)',
                            border: '1px solid rgba(239, 68, 68, 0.3)',
                            borderRadius: '6px',
                            color: '#ef4444',
                            fontWeight: 700,
                            fontSize: '12px',
                            cursor: 'pointer',
                            padding: '8px 12px',
                            minHeight: '40px',
                            touchAction: 'manipulation'
                        }}
                        aria-label="Remove promo code"
                    >
                        Remove ✕
                    </button>
                </div>
            ) : (
                <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                        type="text"
                        placeholder="e.g. WELCOME10"
                        value={couponCodeInput}
                        onChange={(e) => {
                            setCouponCodeInput(e.target.value.toUpperCase());
                            setCouponError('');
                        }}
                        style={{
                            flex: 1,
                            padding: '10px 12px',
                            borderRadius: '8px',
                            border: '1px solid var(--color-medium-gray, rgba(255,255,255,0.15))',
                            backgroundColor: 'rgba(0,0,0,0.3)',
                            color: '#fff',
                            fontSize: '16px',
                            textTransform: 'uppercase',
                            fontWeight: 600,
                            letterSpacing: '0.5px',
                            minHeight: '48px'
                        }}
                        aria-label="Promo code input"
                    />
                    <button
                        type="button"
                        onClick={handleApplyCoupon}
                        style={{
                            backgroundColor: 'var(--color-accent, #FFB400)',
                            color: '#000',
                            border: 'none',
                            borderRadius: '8px',
                            padding: '10px 18px',
                            fontWeight: 700,
                            fontSize: '14px',
                            cursor: 'pointer',
                            minHeight: '48px',
                            minWidth: '80px',
                            touchAction: 'manipulation'
                        }}
                    >
                        Apply
                    </button>
                </div>
            )}

            {couponError && (
                <div style={{ color: '#ef4444', fontSize: '12px', marginTop: '6px', fontWeight: 500 }}>
                    {couponError}
                </div>
            )}
            {couponSuccess && !couponError && (
                <div style={{ color: '#10b981', fontSize: '12px', marginTop: '6px', fontWeight: 600 }}>
                    {couponSuccess}
                </div>
            )}
        </div>
    );

    return (
        <>
            <div className="cart-backdrop" onClick={onClose}></div>
            <div className={`cart-sidebar ${isOpen ? 'open' : ''}`}>
                <div className="bottom-sheet-handle" aria-hidden="true"></div>
                <div className="cart-header">
                    {(isCheckout || authChoice) && (
                        <button
                            className="cart-back-btn"
                            onClick={handleClose}
                            aria-label="Go back"
                        >
                            ← Back
                        </button>
                    )}
                    <h2 className="cart-title">
                        {authChoice ? 'Sign In' : (isCheckout ? (isStaffMode ? '⚡ Quick POS Order' : 'Checkout') : 'Your Order')}
                    </h2>
                    {isStaffMode && isCheckout && (
                        <span style={{
                            fontSize: '11px',
                            color: '#10B981',
                            fontWeight: 'bold',
                            marginLeft: '8px',
                            padding: '2px 8px',
                            borderRadius: '4px',
                            backgroundColor: 'rgba(16, 185, 129, 0.15)'
                        }}>
                            STAFF POS
                        </span>
                    )}
                    <button className="cart-close" onClick={onClose} aria-label="Close cart">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M18 6L6 18M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <div className="cart-body">
                    {authChoice ? (
                        <div className="auth-choice-container">
                            <div className="auth-benefits">
                                <h3>Order with Fine Burger</h3>
                                <ul>
                                    <li>Track live delivery in real time</li>
                                    <li>Save delivery addresses</li>
                                    <li>Quick 1-tap reordering</li>
                                </ul>
                            </div>

                            <button
                                className="auth-choice-btn primary"
                                onClick={() => setIsAuthModalOpen(true)}
                            >
                                Sign In / Register
                            </button>

                            <div className="auth-divider">
                                <span>OR</span>
                            </div>

                            <button
                                className="auth-choice-btn guest"
                                onClick={handleGuestCheckout}
                            >
                                Continue as Guest
                            </button>
                        </div>
                    ) : isCheckout ? (
                        <form onSubmit={handlePlaceOrder} className="checkout-form">
                            {/* Order Type Selector */}
                            <div className="form-group">
                                <label className="form-label" style={{ color: 'var(--color-text-secondary)' }}>Fulfillment Method</label>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    {(isStaffMode ? ['Dine-in', 'Takeaway'] : ['Delivery', 'Takeaway', 'Dine-in']).map(type => (
                                        <button
                                            key={type}
                                            type="button"
                                            onClick={() => handleOrderTypeChange(type)}
                                            style={{
                                                flex: 1,
                                                minHeight: '48px',
                                                padding: '12px 6px',
                                                borderRadius: '8px',
                                                border: orderType === type ? '2px solid var(--color-accent)' : '1px solid var(--color-medium-gray)',
                                                backgroundColor: orderType === type ? 'var(--color-accent)' : 'var(--color-surface)',
                                                color: orderType === type ? '#000' : 'var(--color-text-primary)',
                                                fontWeight: orderType === type ? 800 : 600,
                                                cursor: 'pointer',
                                                fontSize: '14px',
                                                transition: 'all 0.15s ease',
                                                touchAction: 'manipulation'
                                            }}
                                        >
                                            {type === 'Delivery' ? '🛵 Delivery' : type === 'Takeaway' ? '🛍️ Takeaway' : '🍽️ Dine-in'}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* POS Mode: Takeaway Fields */}
                            {isStaffMode && orderType === 'Takeaway' && (
                                <>
                                    <div className="form-group">
                                        <label className="form-label" style={{ color: 'var(--color-text-secondary)' }}>Customer Name *</label>
                                        <input
                                            type="text"
                                            name="name"
                                            className="form-input"
                                            placeholder="Customer name (e.g. Ali Ahmed)"
                                            value={customerDetails.name}
                                            onChange={handleInputChange}
                                            autoFocus
                                            required
                                            style={{ fontSize: '16px' }}
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label" style={{ color: 'var(--color-text-secondary)' }}>Order Taker / Staff Name</label>
                                        <input
                                            type="text"
                                            name="orderTaker"
                                            className="form-input"
                                            placeholder="e.g. Counter Staff / Rashid"
                                            value={customerDetails.orderTaker}
                                            onChange={handleInputChange}
                                            style={{ fontSize: '15px' }}
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label" style={{ color: 'var(--color-text-secondary)' }}>Mobile Phone (Optional)</label>
                                        <input
                                            type="tel"
                                            name="phone"
                                            className="form-input"
                                            placeholder="0300 1234567"
                                            value={customerDetails.phone}
                                            onChange={handleInputChange}
                                        />
                                    </div>
                                </>
                            )}

                            {/* Online Customer: Name & Phone */}
                            {!isStaffMode && (
                                <>
                                    <div className="form-group">
                                        <label className="form-label" style={{ color: 'var(--color-text-secondary)' }}>Full Name *</label>
                                        <input
                                            type="text"
                                            name="name"
                                            className="form-input"
                                            placeholder="Your full name"
                                            value={customerDetails.name}
                                            onChange={handleInputChange}
                                            required
                                        />
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label" style={{ color: 'var(--color-text-secondary)' }}>Mobile Phone *</label>
                                        <input
                                            type="tel"
                                            name="phone"
                                            className="form-input"
                                            placeholder="0300 1234567"
                                            value={customerDetails.phone}
                                            onChange={handleInputChange}
                                            required
                                        />
                                        <small style={{ color: 'var(--color-text-muted)', fontSize: '11px', marginTop: '4px', display: 'block' }}>
                                            {orderType === 'Delivery'
                                                ? 'For order status and delivery courier updates'
                                                : 'For order status and pickup updates'}
                                        </small>
                                    </div>
                                </>
                            )}

                            {/* Unified Table Number for Dine-in (both POS and Online customer) */}
                            {orderType === 'Dine-in' && (
                                <>
                                    <div className="form-group">
                                        <label className="form-label" style={{ color: 'var(--color-text-secondary)' }}>Table Number *</label>
                                        <input
                                            type="text"
                                            name="tableNumber"
                                            className="form-input"
                                            placeholder="e.g. Table 4"
                                            value={customerDetails.tableNumber}
                                            onChange={handleInputChange}
                                            autoFocus={isStaffMode}
                                            required
                                            style={{ fontSize: isStaffMode ? '18px' : 'inherit', fontWeight: isStaffMode ? 'bold' : 'normal' }}
                                        />
                                    </div>

                                    {isStaffMode && (
                                        <div className="form-group">
                                            <label className="form-label" style={{ color: 'var(--color-text-secondary)' }}>Order Taker / Waiter Name</label>
                                            <input
                                                type="text"
                                                name="orderTaker"
                                                className="form-input"
                                                placeholder="e.g. Rashid / Waiter 2"
                                                value={customerDetails.orderTaker}
                                                onChange={handleInputChange}
                                                style={{ fontSize: '15px' }}
                                            />
                                            <small style={{ color: 'var(--color-text-muted)', fontSize: '11px', marginTop: '2px', display: 'block' }}>
                                                Will be printed on the kitchen token & customer bill
                                            </small>
                                        </div>
                                    )}
                                </>
                            )}

                            {/* Online Customer: Delivery Address & Map */}
                            {!isStaffMode && orderType === 'Delivery' && (
                                <div className="form-group">
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                                        <label className="form-label" style={{ margin: 0, color: 'var(--color-text-secondary)' }}>Delivery Address *</label>
                                        <button
                                            type="button"
                                            onClick={() => setShowMap(!showMap)}
                                            style={{
                                                background: 'none',
                                                border: 'none',
                                                color: 'var(--color-accent)',
                                                fontSize: '12px',
                                                cursor: 'pointer',
                                                textDecoration: 'underline'
                                            }}
                                        >
                                            {showMap ? 'Hide Map' : '📍 Pin on Map'}
                                        </button>
                                    </div>

                                    {showMap && (
                                        <div style={{ marginBottom: '10px' }}>
                                            <LocationPicker onAddressSelect={handleAddressSelect} />
                                        </div>
                                    )}

                                    <textarea
                                        name="address"
                                        className="form-textarea"
                                        placeholder="House #, Street #, Area, Landmark (e.g. Near Shalimar Gardens, Baghbanpura)"
                                        value={customerDetails.address}
                                        onChange={handleInputChange}
                                        required
                                        rows="3"
                                    ></textarea>
                                </div>
                            )}

                            {/* Promo Coupon Input in Checkout */}
                            {renderPromoBox()}

                            {/* Price Summary */}
                            <div style={{ marginTop: 'var(--spacing-md)', borderTop: '1px solid var(--color-medium-gray)', paddingTop: 'var(--spacing-md)' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}>
                                    <span>Subtotal:</span>
                                    <span style={{ color: 'var(--color-text-primary)' }}>Rs. {grossSubtotal}</span>
                                </div>
                                {totalDiscountSavings > 0 && (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', color: '#10b981', fontSize: 'var(--font-size-sm)', fontWeight: 600 }}>
                                        <span>Discount Savings:</span>
                                        <span>-Rs. {totalDiscountSavings}</span>
                                    </div>
                                )}
                                {orderType === 'Delivery' && (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}>
                                        <span>Delivery Fee:</span>
                                        <span style={{ color: 'var(--color-text-primary)' }}>Rs. {deliveryFee}</span>
                                    </div>
                                )}
                                <div className="cart-total" style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px dashed rgba(255,255,255,0.1)' }}>
                                    <span className="cart-total-label">Grand Total:</span>
                                    <span className="cart-total-amount">Rs. {calculateTotal()}</span>
                                </div>
                                {totalDiscountSavings > 0 && (
                                    <div style={{ color: '#10b981', fontSize: '12px', textAlign: 'right', marginTop: '2px', fontWeight: 600 }}>
                                        🎉 Total Savings: Rs. {totalDiscountSavings}
                                    </div>
                                )}
                                <div style={{ color: 'var(--color-text-muted)', fontSize: '12px', textAlign: 'right', marginTop: '4px' }}>
                                    Payment: Cash on Delivery (COD)
                                </div>
                            </div>

                            <button type="submit" className="cart-checkout-btn" disabled={loading} style={{ marginTop: 'var(--spacing-lg)' }}>
                                {loading ? 'Placing Order...' : (isStaffMode ? 'Send to Kitchen' : 'Confirm Order')}
                            </button>
                        </form>
                    ) : (
                        activeCartItems.length === 0 ? (
                            <div className="cart-empty">
                                <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                                    <circle cx="9" cy="21" r="1" />
                                    <circle cx="20" cy="21" r="1" />
                                    <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
                                </svg>
                                <p>Your cart is empty</p>
                                <button
                                    className="btn btn-secondary"
                                    onClick={onClose}
                                    style={{ marginTop: '16px', fontSize: '13px' }}
                                >
                                    Browse Menu
                                </button>
                            </div>
                        ) : (
                            <div className="cart-items">
                                {activeCartItems.map((item, index) => {
                                    const unitPrice = getItemUnitPrice(item);
                                    const lineTotal = unitPrice * item.quantity;
                                    return (
                                        <div key={index} className="cart-item">
                                            <div
                                                className="cart-item-image"
                                                style={{ backgroundImage: `url(${item.imageUrl})` }}
                                            ></div>

                                            <div className="cart-item-details">
                                                <h3 className="cart-item-name">{item.name}</h3>

                                                {item.selectedVariations && Object.keys(item.selectedVariations).length > 0 && (
                                                    <div className="cart-item-variations">
                                                        {Object.entries(item.selectedVariations).map(([key, value]) => (
                                                            <span key={key} className="variation-tag">
                                                                {key}: {value}
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}

                                                <div className="cart-item-footer">
                                                    <div className="cart-item-quantity">
                                                        <button
                                                            className="quantity-btn-small"
                                                            onClick={() => onUpdateQuantity(index, -1)}
                                                            aria-label="Decrease quantity"
                                                        >
                                                            −
                                                        </button>
                                                        <input
                                                            type="number"
                                                            min="1"
                                                            className="cart-quantity-input"
                                                            value={item.quantity}
                                                            onChange={(e) => {
                                                                const val = parseInt(e.target.value, 10);
                                                                if (!isNaN(val) && val >= 1) {
                                                                    if (item.stockLevel !== undefined && val > item.stockLevel) {
                                                                        onUpdateQuantity(index, item.stockLevel, true);
                                                                    } else {
                                                                        onUpdateQuantity(index, val, true);
                                                                    }
                                                                }
                                                            }}
                                                            onBlur={(e) => {
                                                                if (!e.target.value || parseInt(e.target.value, 10) < 1) {
                                                                    onUpdateQuantity(index, 1, true);
                                                                }
                                                            }}
                                                            aria-label="Item quantity"
                                                        />
                                                        <button
                                                            className="quantity-btn-small"
                                                            onClick={() => {
                                                                if (item.stockLevel !== undefined && item.quantity >= item.stockLevel) return;
                                                                onUpdateQuantity(index, 1);
                                                            }}
                                                            disabled={item.stockLevel !== undefined && item.quantity >= item.stockLevel}
                                                            aria-label="Increase quantity"
                                                        >
                                                            +
                                                        </button>
                                                    </div>

                                                    <div style={{ textAlign: 'right' }}>
                                                        <span className="cart-item-price">Rs. {lineTotal}</span>
                                                        {item.hasDiscount && (
                                                            <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.45)', textDecoration: 'line-through' }}>
                                                                Rs. {getItemOriginalUnitPrice(item) * item.quantity}
                                                            </div>
                                                        )}
                                                        {item.badge && (
                                                            <span style={{ fontSize: '10px', backgroundColor: '#ef4444', color: '#fff', padding: '1px 5px', borderRadius: '3px', fontWeight: 700, marginLeft: '4px' }}>
                                                                {item.badge}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>

                                            <button
                                                className="cart-item-remove"
                                                onClick={() => onRemoveItem(index)}
                                                aria-label="Remove item"
                                            >
                                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                    <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                                                </svg>
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        )
                    )}
                </div>

                {!isCheckout && !authChoice && activeCartItems.length > 0 && (
                    <div className="cart-footer">
                        {renderPromoBox()}

                        {totalDiscountSavings > 0 && (
                            <div style={{
                                backgroundColor: 'rgba(16, 185, 129, 0.12)',
                                border: '1px solid rgba(16, 185, 129, 0.3)',
                                borderRadius: '6px',
                                padding: '6px 12px',
                                marginBottom: '10px',
                                color: '#10b981',
                                fontSize: '12px',
                                fontWeight: 700,
                                display: 'flex',
                                justifyContent: 'space-between'
                            }}>
                                <span>Promotional Discount:</span>
                                <span>-Rs. {totalDiscountSavings} Saved!</span>
                            </div>
                        )}
                        <div className="cart-total">
                            <span className="cart-total-label">Subtotal:</span>
                            <div style={{ textAlign: 'right' }}>
                                <span className="cart-total-amount">Rs. {netSubtotal}</span>
                                {totalDiscountSavings > 0 && (
                                    <span style={{ display: 'block', fontSize: '12px', color: 'rgba(255,255,255,0.45)', textDecoration: 'line-through' }}>
                                        Rs. {grossSubtotal}
                                    </span>
                                )}
                            </div>
                        </div>
                        {!isStaffMode && !storeOpen ? (
                            <div style={{
                                backgroundColor: 'rgba(239, 68, 68, 0.15)',
                                border: '1px solid rgba(239, 68, 68, 0.4)',
                                borderRadius: '8px',
                                padding: '12px 14px',
                                color: '#ff6b6b',
                                textAlign: 'center',
                                fontSize: '13px',
                                fontWeight: 600,
                                lineHeight: 1.4
                            }}>
                                <div style={{ fontSize: '20px', marginBottom: '4px' }}>🌙</div>
                                <div><strong>Fine Burger is currently closed</strong></div>
                                <div style={{ fontSize: '11px', color: 'rgba(255, 255, 255, 0.7)', marginTop: '2px' }}>
                                    Online delivery orders are accepted during operating hours (5:00 PM – 3:00 AM).
                                </div>
                            </div>
                        ) : (
                            <button className="cart-checkout-btn" onClick={handleProceedToCheckout}>
                                Proceed to Checkout ➔
                            </button>
                        )}
                    </div>
                )}
            </div>

            <AuthModal
                isOpen={isAuthModalOpen}
                onClose={() => setIsAuthModalOpen(false)}
                onLoginSuccess={() => {
                    setIsAuthModalOpen(false);
                    setAuthChoice(false);
                    setIsCheckout(true);
                }}
            />
        </>
    );
};

export default Cart;