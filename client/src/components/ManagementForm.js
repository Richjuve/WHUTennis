import React from 'react';
import {Modal} from 'react-bootstrap';

export function ManagementChoice({label,name,options,draft,onChange,stacked=false,wide=false}) {
  return <fieldset className={`management-choice${wide ? ' management-field-wide' : ''}`}>
    <legend>{label}</legend>
    <div className={stacked ? 'management-choice-list' : 'management-choice-segments'}>
      {options.map(([value,text])=><label key={value} className="management-choice-option">
        <input type="radio" className={stacked ? '' : 'visually-hidden'} name={name}
          value={value} checked={draft[name]===value} onChange={onChange} />
        <span>{text}</span>
      </label>)}
    </div>
  </fieldset>;
}

export default function ManagementForm({title,submitLabel,busy,error,onClose,onSubmit,children}) {
  return <Modal show centered scrollable onHide={busy ? undefined : onClose}
    aria-labelledby="management-form-title" dialogClassName="tournament-builder management-dialog">
    <Modal.Header closeButton={!busy}>
      <Modal.Title as="h2" id="management-form-title">{title}</Modal.Title>
    </Modal.Header>
    <form className="management-dialog-form" onSubmit={onSubmit} aria-busy={busy}>
      <Modal.Body>
        {error && <p className="alert alert-danger" role="alert">{error}</p>}
        <fieldset disabled={busy}>
          {children}
        </fieldset>
      </Modal.Body>
      <Modal.Footer>
        <button className="tb-button management-secondary" type="button" disabled={busy} onClick={onClose}>取消</button>
        <button className="tb-button tb-button-primary" type="submit" disabled={busy}>{busy ? '正在保存…' : submitLabel}</button>
      </Modal.Footer>
    </form>
  </Modal>;
}
