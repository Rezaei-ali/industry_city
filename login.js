/* Static local login for the Isfahan Science and Research Town WebGIS build.
   This is presentation-level access control only: the app is a static file. */
(function(){
  'use strict';
  var KEY = 'jay.auth';
  var APP_TITLE = document.title;
  var screen = document.getElementById('loginScreen');
  if(!screen) return;

  var form = document.getElementById('loginForm');
  var user = document.getElementById('loginUser');
  var pass = document.getElementById('loginPass');
  var eye = document.getElementById('loginEye');
  var authError = document.getElementById('loginAuthError');
  var appRegions = Array.prototype.slice.call(document.querySelectorAll('header,main'));

  function storageGet(){
    try{ return sessionStorage.getItem(KEY) === '1'; }catch(e){ return false; }
  }
  function storageSet(){
    try{ sessionStorage.setItem(KEY, '1'); }catch(e){}
  }
  function lockApp(locked){
    appRegions.forEach(function(el){
      if('inert' in el) el.inert = locked;
      if(locked) el.setAttribute('aria-hidden','true');
      else el.removeAttribute('aria-hidden');
    });
  }
  function hideAuthError(){
    authError.classList.remove('on');
    authError.textContent = '';
  }
  function fieldParts(name){
    var item = form.querySelector('[data-field="' + name + '"]');
    return { item:item, input:item.querySelector('input'), error:item.querySelector('.login-error') };
  }
  function setFieldError(name, on){
    var p = fieldParts(name);
    p.item.classList.toggle('has-error', !!on);
    p.input.setAttribute('aria-invalid', on ? 'true' : 'false');
  }
  function clearFieldError(name){
    setFieldError(name, false);
  }
  function clearAll(){
    clearFieldError('username');
    clearFieldError('password');
    hideAuthError();
  }
  function grant(){
    storageSet();
    document.documentElement.classList.add('auth-ok');
    document.title = APP_TITLE;
    lockApp(false);
    screen.setAttribute('aria-hidden','true');
  }
  function deny(){
    authError.textContent = 'نام کاربری یا رمز عبور اشتباه است';
    authError.classList.add('on');
    pass.focus();
    pass.select();
  }

  if(storageGet()){
    document.documentElement.classList.add('auth-ok');
    screen.setAttribute('aria-hidden','true');
    lockApp(false);
  }else{
    document.title = 'webgis';
    screen.removeAttribute('aria-hidden');
    lockApp(true);
  }

  user.addEventListener('input', function(){ clearFieldError('username'); hideAuthError(); });
  pass.addEventListener('input', function(){ clearFieldError('password'); hideAuthError(); });

  form.addEventListener('submit', function(e){
    e.preventDefault();
    hideAuthError();
    var username = user.value.trim();
    var password = pass.value;
    clearFieldError('username');
    clearFieldError('password');

    var firstBad = null;
    if(!username){ setFieldError('username', true); firstBad = user; }
    if(!password){ setFieldError('password', true); firstBad = firstBad || pass; }
    if(firstBad){ firstBad.focus(); return; }

    if(username === 'admin' && password === 'adminsaee'){
      grant();
    }else{
      deny();
    }
  });

  eye.addEventListener('click', function(){
    var show = pass.type === 'password';
    pass.type = show ? 'text' : 'password';
    eye.classList.toggle('is-visible', show);
    eye.setAttribute('aria-label', show ? 'پنهان‌کردن رمز عبور' : 'نمایش رمز عبور');
    pass.focus();
    var end = pass.value.length;
    try{ pass.setSelectionRange(end,end); }catch(e){}
  });
})();
