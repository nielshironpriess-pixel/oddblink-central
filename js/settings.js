// Indstillinger der bruges både af siden og af serverfunktionerne i /api.
// Indsæt værdierne fra Supabase → Project Settings → API.
// "anon/publishable"-nøglen må gerne ligge her: databasen er låst med Row Level Security,
// så kun den, der er logget ind, kan læse eller skrive noget.
// Står felterne tomme, kører siden i demo-tilstand med eksempeldata.
export const SUPABASE_URL = 'https://oysfkjpjxhazyyaidxdl.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_p78ywi-mFCczjx2IJbamlw_YxC-q7Fa';

export const APP_NAME = 'OddBlink Central';
