// The entry of `mailproto.filters`. MAIL IS PRIVATE: it logs nothing.
import { registries } from 'ferrobase:server'
import { markAutomatic } from './automatic'

registries.provide('mailproto.filters', markAutomatic)
