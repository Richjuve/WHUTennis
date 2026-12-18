import React from 'react';

export default function ProfileFields({value,onChange}) {
  return <div className="management-fields">
    {[
      ['name','姓名',true],['student_id','学号',false],['gender','性别',false],
      ['college','学院',false],['phone','电话',false]
    ].map(([field,label,required])=><div key={field} className={`tb-field ${field==='name'?'management-field-wide':''}`}>
      <label htmlFor={`profile-${field}`}>{label}</label>
      {field==='gender' ? <select id={`profile-${field}`} name={field} value={({male:'男',m:'男',female:'女',f:'女'}[String(value[field]).toLowerCase()] || value[field] || '')} onChange={onChange}>
        <option value="">未填写</option><option value="男">男</option><option value="女">女</option>
      </select> : <input id={`profile-${field}`} name={field} type={field==='phone'?'tel':'text'}
        required={required} autoFocus={field==='name'} value={value[field] || ''} onChange={onChange} />}
    </div>)}
  </div>;
}
