import React, { useState, useEffect, useMemo } from 'react';

const PosEditOrderModal = ({ order, orderRef, menuItems = [], isOpen, onClose, onSave }) => {
    const [orderType, setOrderType] = useState('Dine-in');
    const [tableNumber, setTableNumber] = useState('');
    const [customerName, setCustomerName] = useState('');
    const [customerPhone, setCustomerPhone] = useState('');
    const [orderTaker, setOrderTaker] = useState('');
    const [notes, setNotes] = useState('');
    const [editReason, setEditReason] = useState('');
    const [items, setItems] = useState([]);

    const [menuSearch, setMenuSearch] = useState('');
    const [selectedMenuItem, setSelectedMenuItem] = useState(null);
    const [selectedVariations, setSelectedVariations] = useState({});
    const [saving, setSaving] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');

    useEffect(() => {
        if (!isOpen || !order) return;

        setOrderType(order.orderType || 'Dine-in');
        setTableNumber(order.customer?.tableNumber || '');
        setCustomerName(order.customer?.name || '');
        setCustomerPhone(order.customer?.phone || '');
        setOrderTaker(order.orderTaker || order.customer?.orderTaker || '');
        setNotes(order.notes || '');
        setEditReason('');
        setItems(
            (order.items || []).map((item) => ({
                ...item,
                quantity: Number(item.quantity) || 1,
                unitPrice: Number(item.unitPrice ?? item.price) || 0,
                price: Number(item.unitPrice ?? item.price) || 0,
            }))
        );
        setMenuSearch('');
        setSelectedMenuItem(null);
        setSelectedVariations({});
        setErrorMsg('');
    }, [isOpen, order?.id]);

    const filteredMenu = useMemo(() => {
        const available = (menuItems || []).filter((m) => m.inStock !== false);
        const q = menuSearch.trim().toLowerCase();
        if (!q) return available.slice(0, 10);
        return available
            .filter((m) => (m.name || '').toLowerCase().includes(q) || (m.category || '').toLowerCase().includes(q))
            .slice(0, 15);
    }, [menuItems, menuSearch]);

    const subtotal = useMemo(() => {
        return items.reduce((sum, item) => {
            const price = Number(item.unitPrice ?? item.price) || 0;
            const qty = Number(item.quantity) || 0;
            return sum + price * qty;
        }, 0);
    }, [items]);

    const existingDiscount = Math.max(0, Number(order?.discount) || 0);
    const effectiveDiscount = Math.min(subtotal, existingDiscount);
    const total = Math.max(0, subtotal - effectiveDiscount);

    if (!isOpen || !order) return null;

    const isLocked = !['pending', 'preparing', 'ready'].includes(order.status);

    const getEffectiveMenuPrice = (m) => {
        if (m.hasDiscount && typeof m.discountedPrice === 'number') {
            return m.discountedPrice;
        }
        return Number(m.price) || 0;
    };

    const handleSelectMenuItem = (menuItem) => {
        const hasVariations = Array.isArray(menuItem.variations) && menuItem.variations.length > 0;
        if (!hasVariations) {
            addItemToOrder(menuItem, {});
            return;
        }
        const defaults = {};
        menuItem.variations.forEach((v) => {
            if (v.name && Array.isArray(v.options) && v.options.length > 0) {
                defaults[v.name] = v.options[0];
            }
        });
        setSelectedMenuItem(menuItem);
        setSelectedVariations(defaults);
    };

    const addItemToOrder = (menuItem, variationsObj) => {
        const price = getEffectiveMenuPrice(menuItem);
        const varKey = JSON.stringify(variationsObj || {});

        setItems((prev) => {
            const existingIdx = prev.findIndex(
                (it) => it.id === menuItem.id && JSON.stringify(it.selectedVariations || {}) === varKey
            );
            if (existingIdx >= 0) {
                const updated = [...prev];
                updated[existingIdx] = {
                    ...updated[existingIdx],
                    quantity: (Number(updated[existingIdx].quantity) || 1) + 1,
                };
                return updated;
            }
            return [
                ...prev,
                {
                    id: menuItem.id,
                    name: menuItem.name,
                    price,
                    unitPrice: price,
                    quantity: 1,
                    selectedVariations: variationsObj || {},
                    image: menuItem.image || '',
                },
            ];
        });

        setSelectedMenuItem(null);
        setSelectedVariations({});
        setMenuSearch('');
    };

    const handleQtyChange = (idx, nextQty) => {
        const parsed = parseInt(nextQty, 10);
        if (isNaN(parsed) || parsed < 1) return;
        setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, quantity: parsed } : it)));
    };

    const handleRemoveItem = (idx) => {
        setItems((prev) => prev.filter((_, i) => i !== idx));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setErrorMsg('');

        if (isLocked) {
            setErrorMsg('This order has already been completed or cancelled and can no longer be edited.');
            return;
        }
        if (items.length === 0) {
            setErrorMsg('Order must contain at least one item.');
            return;
        }
        if (orderType === 'Dine-in' && !tableNumber.trim()) {
            setErrorMsg('Please enter the Table Number for Dine-in orders.');
            return;
        }
        if (orderType === 'Takeaway' && !customerName.trim()) {
            setErrorMsg('Please enter the Customer Name for Takeaway orders.');
            return;
        }

        setSaving(true);
        try {
            const payload = {
                orderType,
                paymentMethod: order.paymentMethod || 'Cash',
                orderTaker: orderTaker.trim(),
                notes: notes.trim(),
                editReason: editReason.trim(),
                items: items.map((it) => ({
                    ...it,
                    quantity: Number(it.quantity) || 1,
                    unitPrice: Number(it.unitPrice ?? it.price) || 0,
                    price: Number(it.unitPrice ?? it.price) || 0,
                })),
                subtotal,
                discount: effectiveDiscount,
                total,
                customer: {
                    ...(order.customer || {}),
                    name: orderType === 'Dine-in' ? (customerName.trim() || `Table #${tableNumber.trim()}`) : customerName.trim(),
                    phone: customerPhone.trim(),
                    tableNumber: orderType === 'Dine-in' ? tableNumber.trim() : '',
                    orderTaker: orderTaker.trim(),
                },
            };

            const res = await onSave(order.id, payload);
            if (res?.success) {
                onClose();
            } else {
                setErrorMsg(res?.error || 'Failed to save changes.');
            }
        } catch (err) {
            setErrorMsg(err.message || 'Failed to save changes.');
        } finally {
            setSaving(false);
        }
    };

    const inputStyle = {
        width: '100%',
        padding: '10px 12px',
        backgroundColor: '#0c0e14',
        border: '1px solid rgba(255,255,255,0.14)',
        borderRadius: '8px',
        color: '#fff',
        fontSize: '14px',
        boxSizing: 'border-box',
    };

    const labelStyle = {
        display: 'block',
        fontSize: '11px',
        fontWeight: 700,
        color: '#94a3b8',
        marginBottom: '5px',
        textTransform: 'uppercase',
        letterSpacing: '0.4px',
    };

    return (
        <div
            onClick={onClose}
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(0,0,0,0.85)',
                zIndex: 9998,
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                padding: '14px',
                backdropFilter: 'blur(6px)',
            }}
        >
            <div
                onClick={(e) => e.stopPropagation()}
                style={{
                    backgroundColor: '#14171f',
                    borderRadius: '14px',
                    width: '100%',
                    maxWidth: '720px',
                    maxHeight: '92vh',
                    overflowY: 'auto',
                    border: '1px solid rgba(255, 180, 0, 0.35)',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.85)',
                }}
            >
                <form onSubmit={handleSubmit} style={{ padding: '20px' }}>
                    {/* Header */}
                    <div
                        style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'flex-start',
                            borderBottom: '1px solid rgba(255,255,255,0.1)',
                            paddingBottom: '12px',
                            marginBottom: '16px',
                            gap: '12px',
                        }}
                    >
                        <div>
                            <h2 style={{ margin: 0, fontSize: '19px', fontWeight: 800, color: '#fff' }}>
                                ✏️ Edit POS Order #{orderRef}
                            </h2>
                            <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: '3px' }}>
                                Owner-authorized edit • Changes sync live with Kitchen &amp; Admin POS
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            style={{
                                background: 'rgba(255,255,255,0.08)',
                                border: 'none',
                                color: '#e2e8f0',
                                borderRadius: '8px',
                                width: '34px',
                                height: '34px',
                                cursor: 'pointer',
                                fontSize: '18px',
                                flexShrink: 0,
                            }}
                            aria-label="Close"
                        >
                            ✕
                        </button>
                    </div>

                    {isLocked && (
                        <div
                            style={{
                                backgroundColor: 'rgba(239, 68, 68, 0.15)',
                                border: '1px solid rgba(239, 68, 68, 0.45)',
                                color: '#fca5a5',
                                padding: '10px 12px',
                                borderRadius: '8px',
                                fontSize: '13px',
                                fontWeight: 600,
                                marginBottom: '14px',
                            }}
                        >
                            🔒 This order has been marked {order.status} and is now locked from editing.
                        </div>
                    )}

                    {errorMsg && (
                        <div
                            style={{
                                backgroundColor: 'rgba(239, 68, 68, 0.15)',
                                border: '1px solid rgba(239, 68, 68, 0.45)',
                                color: '#fca5a5',
                                padding: '10px 12px',
                                borderRadius: '8px',
                                fontSize: '13px',
                                marginBottom: '14px',
                            }}
                        >
                            {errorMsg}
                        </div>
                    )}

                    {/* Table / Customer Details */}
                    <div
                        style={{
                            backgroundColor: '#1d222d',
                            padding: '14px',
                            borderRadius: '10px',
                            marginBottom: '16px',
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                            gap: '12px',
                        }}
                    >
                        <div>
                            <label style={labelStyle}>Order Type</label>
                            <select
                                value={orderType}
                                onChange={(e) => setOrderType(e.target.value)}
                                style={inputStyle}
                                disabled={isLocked}
                            >
                                <option value="Dine-in">Dine-in</option>
                                <option value="Takeaway">Takeaway</option>
                            </select>
                        </div>

                        {orderType === 'Dine-in' ? (
                            <div>
                                <label style={labelStyle}>Table Number *</label>
                                <input
                                    type="text"
                                    value={tableNumber}
                                    onChange={(e) => setTableNumber(e.target.value)}
                                    placeholder="e.g. 5"
                                    style={inputStyle}
                                    disabled={isLocked}
                                />
                            </div>
                        ) : (
                            <div>
                                <label style={labelStyle}>Customer Name *</label>
                                <input
                                    type="text"
                                    value={customerName}
                                    onChange={(e) => setCustomerName(e.target.value)}
                                    placeholder="Customer name"
                                    style={inputStyle}
                                    disabled={isLocked}
                                />
                            </div>
                        )}

                        <div>
                            <label style={labelStyle}>Waiter / Order Taker</label>
                            <input
                                type="text"
                                value={orderTaker}
                                onChange={(e) => setOrderTaker(e.target.value)}
                                placeholder="Staff name"
                                style={inputStyle}
                                disabled={isLocked}
                            />
                        </div>

                        <div style={{ gridColumn: '1 / -1' }}>
                            <label style={labelStyle}>Kitchen Notes</label>
                            <input
                                type="text"
                                value={notes}
                                onChange={(e) => setNotes(e.target.value)}
                                placeholder="Optional kitchen notes (e.g. less spicy, no onions)"
                                style={inputStyle}
                                disabled={isLocked}
                            />
                        </div>

                        <div style={{ gridColumn: '1 / -1' }}>
                            <label style={labelStyle}>Reason for Edit (Logged for Owner)</label>
                            <input
                                type="text"
                                value={editReason}
                                onChange={(e) => setEditReason(e.target.value)}
                                placeholder="e.g. Customer added cold drink / changed item"
                                style={inputStyle}
                                disabled={isLocked}
                            />
                        </div>
                    </div>

                    {/* Items Section */}
                    <div
                        style={{
                            backgroundColor: '#1d222d',
                            padding: '14px',
                            borderRadius: '10px',
                            marginBottom: '16px',
                        }}
                    >
                        <div style={{ fontSize: '12px', fontWeight: 700, color: '#FFB400', textTransform: 'uppercase', marginBottom: '10px' }}>
                            Order Items ({items.length})
                        </div>

                        {/* Search Menu to Add */}
                        {!isLocked && (
                            <div style={{ marginBottom: '12px' }}>
                                <input
                                    type="text"
                                    value={menuSearch}
                                    onChange={(e) => setMenuSearch(e.target.value)}
                                    placeholder="🔍 Search menu to add an item..."
                                    style={inputStyle}
                                />

                                {menuSearch.trim() && (
                                    <div
                                        style={{
                                            marginTop: '6px',
                                            maxHeight: '170px',
                                            overflowY: 'auto',
                                            backgroundColor: '#0c0e14',
                                            border: '1px solid rgba(255,255,255,0.12)',
                                            borderRadius: '8px',
                                            padding: '4px',
                                        }}
                                    >
                                        {filteredMenu.length === 0 ? (
                                            <div style={{ padding: '10px', fontSize: '12px', color: '#94a3b8' }}>
                                                No available menu items match your search.
                                            </div>
                                        ) : (
                                            filteredMenu.map((m) => (
                                                <button
                                                    key={m.id}
                                                    type="button"
                                                    onClick={() => handleSelectMenuItem(m)}
                                                    style={{
                                                        width: '100%',
                                                        display: 'flex',
                                                        justifyContent: 'space-between',
                                                        alignItems: 'center',
                                                        padding: '9px 10px',
                                                        background: 'transparent',
                                                        border: 'none',
                                                        borderRadius: '6px',
                                                        color: '#fff',
                                                        cursor: 'pointer',
                                                        textAlign: 'left',
                                                        fontSize: '13px',
                                                    }}
                                                >
                                                    <span>{m.name}</span>
                                                    <span style={{ color: '#FFB400', fontWeight: 700 }}>
                                                        + Rs. {getEffectiveMenuPrice(m)}
                                                    </span>
                                                </button>
                                            ))
                                        )}
                                    </div>
                                )}

                                {selectedMenuItem && (
                                    <div
                                        style={{
                                            marginTop: '10px',
                                            padding: '12px',
                                            backgroundColor: 'rgba(255, 180, 0, 0.08)',
                                            border: '1px solid rgba(255, 180, 0, 0.35)',
                                            borderRadius: '8px',
                                        }}
                                    >
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                            <strong style={{ color: '#fff', fontSize: '13px' }}>
                                                Choose options for {selectedMenuItem.name}
                                            </strong>
                                            <button
                                                type="button"
                                                onClick={() => setSelectedMenuItem(null)}
                                                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: '12px' }}
                                            >
                                                Cancel
                                            </button>
                                        </div>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
                                            {selectedMenuItem.variations.map((v, vi) => (
                                                <div key={vi} style={{ minWidth: '140px', flex: 1 }}>
                                                    <label style={labelStyle}>{v.name}</label>
                                                    <select
                                                        value={selectedVariations[v.name] || ''}
                                                        onChange={(e) =>
                                                            setSelectedVariations((prev) => ({
                                                                ...prev,
                                                                [v.name]: e.target.value,
                                                            }))
                                                        }
                                                        style={inputStyle}
                                                    >
                                                        {(v.options || []).map((opt, oi) => (
                                                            <option key={oi} value={opt}>
                                                                {opt}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>
                                            ))}
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => addItemToOrder(selectedMenuItem, selectedVariations)}
                                            style={{
                                                backgroundColor: '#FFB400',
                                                color: '#000',
                                                border: 'none',
                                                borderRadius: '6px',
                                                padding: '8px 14px',
                                                fontWeight: 700,
                                                fontSize: '12px',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            + Add Item to Order
                                        </button>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Current Items List */}
                        {items.length === 0 ? (
                            <div style={{ padding: '16px', textAlign: 'center', color: '#94a3b8', fontSize: '13px' }}>
                                No items left. Search above to add items.
                            </div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                {items.map((item, idx) => {
                                    const unitPrice = Number(item.unitPrice ?? item.price) || 0;
                                    const qty = Number(item.quantity) || 1;
                                    const varText =
                                        item.selectedVariations && Object.values(item.selectedVariations).length > 0
                                            ? Object.values(item.selectedVariations).join(', ')
                                            : '';

                                    return (
                                        <div
                                            key={`${item.id || item.name}-${idx}`}
                                            style={{
                                                display: 'flex',
                                                flexWrap: 'wrap',
                                                justifyContent: 'space-between',
                                                alignItems: 'center',
                                                gap: '10px',
                                                backgroundColor: '#14171f',
                                                padding: '10px 12px',
                                                borderRadius: '8px',
                                                border: '1px solid rgba(255,255,255,0.06)',
                                            }}
                                        >
                                            <div style={{ flex: '1 1 160px' }}>
                                                <div style={{ color: '#fff', fontWeight: 600, fontSize: '14px' }}>{item.name}</div>
                                                {varText && (
                                                    <div style={{ color: '#94a3b8', fontSize: '11px', marginTop: '2px' }}>{varText}</div>
                                                )}
                                                <div style={{ color: '#94a3b8', fontSize: '12px', marginTop: '2px' }}>
                                                    Rs. {unitPrice} each
                                                </div>
                                            </div>

                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <button
                                                    type="button"
                                                    onClick={() => handleQtyChange(idx, qty - 1)}
                                                    disabled={isLocked || qty <= 1}
                                                    style={{
                                                        width: '32px',
                                                        height: '32px',
                                                        borderRadius: '6px',
                                                        border: '1px solid rgba(255,255,255,0.16)',
                                                        backgroundColor: '#1d222d',
                                                        color: '#fff',
                                                        fontWeight: 700,
                                                        cursor: isLocked || qty <= 1 ? 'not-allowed' : 'pointer',
                                                        opacity: isLocked || qty <= 1 ? 0.45 : 1,
                                                    }}
                                                >
                                                    -
                                                </button>
                                                <input
                                                    type="number"
                                                    min="1"
                                                    value={qty}
                                                    disabled={isLocked}
                                                    onChange={(e) => handleQtyChange(idx, e.target.value)}
                                                    style={{ ...inputStyle, width: '50px', padding: '6px 4px', textAlign: 'center' }}
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => handleQtyChange(idx, qty + 1)}
                                                    disabled={isLocked}
                                                    style={{
                                                        width: '32px',
                                                        height: '32px',
                                                        borderRadius: '6px',
                                                        border: '1px solid rgba(255,255,255,0.16)',
                                                        backgroundColor: '#1d222d',
                                                        color: '#fff',
                                                        fontWeight: 700,
                                                        cursor: isLocked ? 'not-allowed' : 'pointer',
                                                    }}
                                                >
                                                    +
                                                </button>
                                            </div>

                                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                <span style={{ color: '#FFB400', fontWeight: 700, fontSize: '14px', minWidth: '70px', textAlign: 'right' }}>
                                                    Rs. {unitPrice * qty}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() => handleRemoveItem(idx)}
                                                    disabled={isLocked}
                                                    style={{
                                                        background: 'rgba(239, 68, 68, 0.14)',
                                                        border: '1px solid rgba(239, 68, 68, 0.35)',
                                                        color: '#ef4444',
                                                        borderRadius: '6px',
                                                        padding: '6px 9px',
                                                        fontSize: '12px',
                                                        fontWeight: 700,
                                                        cursor: isLocked ? 'not-allowed' : 'pointer',
                                                    }}
                                                    title="Remove item"
                                                >
                                                    ✕
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    {/* Totals Summary */}
                    <div
                        style={{
                            backgroundColor: '#1d222d',
                            padding: '14px',
                            borderRadius: '10px',
                            marginBottom: '18px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '10px',
                        }}
                    >
                        <div style={{ fontSize: '13px', color: '#94a3b8' }}>
                            Subtotal: <strong style={{ color: '#fff' }}>Rs. {subtotal}</strong>
                            {effectiveDiscount > 0 && (
                                <span style={{ marginLeft: '12px', color: '#4ade80' }}>
                                    Discount: -Rs. {effectiveDiscount}
                                </span>
                            )}
                        </div>
                        <div style={{ fontSize: '18px', fontWeight: 800, color: '#FFB400' }}>
                            New Total: Rs. {total}
                        </div>
                    </div>

                    {/* Footer */}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={saving}
                            style={{
                                padding: '11px 18px',
                                borderRadius: '8px',
                                border: '1px solid rgba(255,255,255,0.16)',
                                backgroundColor: 'rgba(255,255,255,0.06)',
                                color: '#e2e8f0',
                                fontWeight: 600,
                                fontSize: '14px',
                                cursor: 'pointer',
                            }}
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={saving || items.length === 0 || isLocked}
                            style={{
                                padding: '11px 22px',
                                borderRadius: '8px',
                                border: 'none',
                                backgroundColor: '#FFB400',
                                color: '#000',
                                fontWeight: 800,
                                fontSize: '14px',
                                cursor: saving || items.length === 0 || isLocked ? 'not-allowed' : 'pointer',
                                opacity: saving || items.length === 0 || isLocked ? 0.55 : 1,
                            }}
                        >
                            {isLocked ? 'Order Locked' : saving ? 'Saving...' : 'Save Order Changes'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};

export default PosEditOrderModal;
