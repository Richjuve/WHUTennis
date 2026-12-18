import React,{useId} from 'react';
import {Dropdown} from 'react-bootstrap';
import './SelectableMenu.css';

export default function SelectableMenu({label,value,options,onChange}) {
  const id=useId();
  const selected=options.find(option=>String(option.value)===String(value));
  return <Dropdown className="whu-choice-select">
    <Dropdown.Toggle id={id} variant="light" aria-label={`${label}：${selected?.label || '请选择'}`}>
      <span>{selected?.label || '请选择'}</span>
    </Dropdown.Toggle>
    <Dropdown.Menu role="menu" aria-labelledby={id}>
      <Dropdown.Header>{label}</Dropdown.Header>
      <div className="whu-choice-options">{options.map(option=>{
        const active=String(option.value)===String(value);
        return <Dropdown.Item as="button" key={option.value} role="menuitemradio" active={active} aria-checked={active}
          onClick={()=>{if(!active)onChange(String(option.value));}}>
          <span>{option.label}</span><span className="whu-choice-check" aria-hidden="true">{active?'✓':''}</span>
        </Dropdown.Item>;
      })}</div>
    </Dropdown.Menu>
  </Dropdown>;
}
