import { createContext, useContext, useLayoutEffect, useMemo, useState } from 'react';

const STORAGE_KEY = 'campus-meals-language';

const FR = {
  'Show password': 'Afficher le mot de passe',
  'Hide password': 'Masquer le mot de passe',
  'Forgot password?': 'Mot de passe oublié ?',
  'Request password reset': 'Demander la réinitialisation',
  'If that account exists, password reset instructions have been sent.': 'Si ce compte existe, les instructions de réinitialisation ont été envoyées.',
  'Open password reset page': 'Ouvrir la page de réinitialisation',
  'Reset password': 'Réinitialiser le mot de passe',
  'Password reset successfully. Redirecting to sign in…': 'Mot de passe réinitialisé avec succès. Redirection vers la connexion…',
  'The password reset link is missing or invalid.': 'Le lien de réinitialisation est manquant ou invalide.',
  'Two-factor verification': 'Vérification à deux facteurs',
  'Enter the 6-digit code from your authenticator app or a recovery code.': 'Saisissez le code à 6 chiffres de votre application d’authentification ou un code de récupération.',
  'Authentication code': 'Code d’authentification',
  'Verify': 'Vérifier',
  'Back to sign in': 'Retour à la connexion',
  'Two-factor authentication': 'Authentification à deux facteurs',
  'Two-factor authentication is enabled for this account.': 'L’authentification à deux facteurs est activée pour ce compte.',
  'Disable 2FA': 'Désactiver la 2FA',
  'Use an authenticator app for an extra sign-in security step.': 'Utilisez une application d’authentification pour ajouter une étape de sécurité à la connexion.',
  'Set up 2FA': 'Configurer la 2FA',
  'Manual setup key': 'Clé de configuration manuelle',
  'Enable 2FA': 'Activer la 2FA',
  'Save your recovery codes': 'Enregistrer vos codes de récupération',
  'Dashboard': 'Tableau de bord',
  'Students': 'Étudiants',
  'Payments': 'Paiements',
  'Meal scanner': 'Scanner les repas',
  'Meals': 'Repas',
  'Attendance': 'Présence',
  'Reports': 'Rapports',
  'Notifications': 'Notifications',
  'Users & staff': 'Utilisateurs et personnel',
  'Settings': 'Paramètres',
  'Audit log': 'Journal d’audit',
  'Organizations': 'Organisations',
  'Platform audit': 'Audit de la plateforme',
  'My account': 'Mon compte',
  'Sign out': 'Se déconnecter',
  'Home': 'Accueil',
  'My QR': 'Mon code QR',
  'Profile': 'Profil',
  'Cafeteria staff': 'Personnel de la cafétéria',
  'Platform administration': 'Administration de la plateforme',
  'Main': 'Menu principal',
  'Student': 'Étudiant',
  'Staff': 'Personnel',
  'Admin': 'Administrateur',
  'Add': 'Ajouter',
  'Add a student': 'Ajouter un étudiant',
  'Add user': 'Ajouter un utilisateur',
  'Add organization': 'Ajouter une organisation',
  'Create organization': 'Créer une organisation',
  'Create': 'Créer',
  'Edit': 'Modifier',
  'Save': 'Enregistrer',
  'Cancel': 'Annuler',
  'Close': 'Fermer',
  'Dismiss': 'Ignorer',
  'Remove': 'Supprimer',
  'Delete': 'Supprimer',
  'Search': 'Rechercher',
  'All': 'Tous',
  'Status': 'Statut',
  'Account': 'Compte',
  'Active': 'Actif',
  'Inactive': 'Inactif',
  'Approved': 'Approuvé',
  'Pending': 'En attente',
  'Rejected': 'Refusé',
  'Suspended': 'Suspendu',
  'Paid': 'Payé',
  'Partially paid': 'Partiellement payé',
  'Unpaid': 'Impayé',
  'Overdue': 'En retard',
  'Refunded': 'Remboursé',
  'No bill': 'Aucune facture',
  'Completed': 'Terminé',
  'Served': 'Servi',
  'Already served': 'Déjà servi',
  'Invalid QR': 'Code QR invalide',
  'QR expired': 'Code QR expiré',
  'Account inactive': 'Compte inactif',
  'Payment not valid': 'Paiement invalide',
  'Payment overdue': 'Paiement en retard',
  'Outside meal time': 'En dehors des heures de repas',
  'Meal not available': 'Repas non disponible',
  'Not in plan': 'Non inclus dans le forfait',
  'Present': 'Présent',
  'Absent': 'Absent',
  'Sent': 'Envoyé',
  'Sent (mock)': 'Envoyé (simulation)',
  'Failed': 'Échec',
  'Queued': 'En attente',
  'Lunch': 'Déjeuner',
  'Dinner': 'Dîner',
  'Yes': 'Oui',
  'No': 'Non',
  'Choose…': 'Choisir…',
  'Choose a plan…': 'Choisir un forfait…',
  'Everyone': 'Tout le monde',
  'Today': 'Aujourd’hui',
  'Registered students': 'Étudiants inscrits',
  'Active students': 'Étudiants actifs',
  'Unpaid or partial': 'Impayés ou partiels',
  'Pending approval': 'En attente d’approbation',
  'Collected this month': 'Encaissé ce mois-ci',
  'Outstanding this month': 'Solde impayé ce mois-ci',
  'Meals this week': 'Repas cette semaine',
  'Attendance today': 'Présence aujourd’hui',
  'Meals served, last 14 days': 'Repas servis au cours des 14 derniers jours',
  'Attendance rate, last 14 days': 'Taux de présence au cours des 14 derniers jours',
  'Revenue by month': 'Recettes par mois',
  'Eligible but not yet eaten today': 'Admissibles n’ayant pas encore mangé aujourd’hui',
  'Everyone eligible has eaten today.': 'Tous les étudiants admissibles ont déjà mangé aujourd’hui.',
  'Students by faculty': 'Étudiants par faculté',
  'Result': 'Résultat',
  'Billed': 'Facturé',
  'past due date + grace': 'après l’échéance et le délai de grâce',
  'From': 'Du',
  'To': 'Au',
  'Date': 'Date',
  'Month': 'Mois',
  'Faculty': 'Faculté',
  'Name or student ID': 'Nom ou numéro étudiant',
  'Name, student ID, email or phone': 'Nom, numéro étudiant, courriel ou téléphone',
  'Name, student ID or reference': 'Nom, numéro étudiant ou référence',
  'Recipient, title or message': 'Destinataire, titre ou message',
  'User, reason or details': 'Utilisateur, motif ou détails',
  'Email': 'Courriel',
  'Password': 'Mot de passe',
  'Confirm password': 'Confirmer le mot de passe',
  'Organization': 'Organisation',
  'Reason': 'Motif',
  'Reason (saved in the platform audit log)': 'Motif (enregistré dans le journal d’audit de la plateforme)',
  'Type a name or student ID': 'Saisir un nom ou un numéro étudiant',
  'Name or email': 'Nom ou courriel',
  'New amount due (RWF)': 'Nouveau montant dû (RWF)',
  'Recorded in the audit log': 'Enregistré dans le journal d’audit',
  'Why is this being refunded?': 'Pourquoi ce remboursement est-il effectué ?',
  'Profile photo': 'Photo de profil',
  'Shown to cafeteria staff when the QR code is scanned.': 'Affichée au personnel de la cafétéria lors du scan du code QR.',
  'Personal details': 'Informations personnelles',
  'Studies': 'Études',
  'Emergency contact': 'Personne à contacter en cas d’urgence',
  '(optional)': '(facultatif)',
  'Program / course': 'Programme / filière',
  'Year': 'Année',
  'Remove photo': 'Supprimer la photo',
  'Remove location': 'Supprimer le lieu',
  'Change photo': 'Changer la photo',
  'Change password': 'Changer le mot de passe',
  'Choose a password': 'Choisir un mot de passe',
  'At least 8 characters with letters and a number': 'Au moins 8 caractères, avec des lettres et un chiffre',
  'Submit registration': 'Envoyer l’inscription',
  'Sign in': 'Se connecter',
  'Register for a meal plan': 'S’inscrire à un forfait repas',
  'Already registered? Sign in': 'Déjà inscrit ? Se connecter',
  'Registration received': 'Inscription reçue',
  'Go to sign in': 'Aller à la connexion',
  'Fill in your details as they appear on your student card. The dining office approves new registrations.': 'Remplissez les champs comme ils apparaissent sur votre carte étudiante. Le service de restauration approuve les nouvelles inscriptions.',
  'Use the email address registered with the dining office.': 'Utilisez l’adresse courriel enregistrée auprès du service de restauration.',
  'Payments, meal passes and attendance for the university dining hall.': 'Paiements, titres de repas et suivi des présences pour le restaurant universitaire.',
  'Students pay monthly, carry one QR pass on their phone, and staff verify each lunch and dinner in about a second.': 'Les étudiants paient chaque mois et conservent leur code QR sur leur téléphone. Le personnel vérifie chaque déjeuner et dîner en environ une seconde.',
  'One scan, one meal': 'Un scan, un repas',
  'Duplicate lunches and dinners are refused.': 'Les scans en double pour le déjeuner ou le dîner sont refusés.',
  'Checked on the server': 'Vérifié par le serveur',
  'Payment, status and meal time are verified on every scan.': 'Le paiement, le statut et l’horaire du repas sont vérifiés à chaque scan.',
  'Nothing to show yet.': 'Rien à afficher pour le moment.',
  'Try again': 'Réessayer',
  'Something went wrong': 'Une erreur s’est produite',
  'Could not load this page.': 'Impossible de charger cette page.',
  'That page does not exist.': 'Cette page n’existe pas.',
  'Go to your home page': 'Aller à votre page d’accueil',
  'Previous page': 'Page précédente',
  'Next page': 'Page suivante',
  'Loading…': 'Chargement…',
  'Record payment': 'Enregistrer le paiement',
  'Refund payment': 'Rembourser le paiement',
  'Refund': 'Rembourser',
  'Payment refunded.': 'Paiement remboursé.',
  'Amount due updated.': 'Montant dû mis à jour.',
  'Payment was already recorded.': 'Ce paiement a déjà été enregistré.',
  'Payment refunded': 'Paiement remboursé',
  'This student has no bill for': 'Cet étudiant n’a pas de facture pour',
  'Student:': 'Étudiant :',
  'Change': 'Changer',
  'Copied.': 'Copié.',
  'Copy': 'Copier',
  'Share these credentials securely. The password is shown only once.': 'Partagez ces identifiants de manière sécurisée. Le mot de passe ne sera affiché qu’une seule fois.',
  'Create organizations, manage their availability, and securely administer each tenant.': 'Créez des organisations, gérez leur disponibilité et administrez chaque espace de manière sécurisée.',
  'Create organizations': 'Créer des organisations',
  'Manage': 'Gérer',
  'Reset data': 'Réinitialiser les données',
  'Permanently clear tenant data': 'Effacer définitivement les données de l’organisation',
  'Initial administrator': 'Administrateur initial',
  'This cannot be undone': 'Cette action est irréversible',
  'Type the organization slug to confirm': 'Saisissez le nom technique de l’organisation pour confirmer',
  'Today’s meals': 'Repas du jour',
  'Meals served today': 'Repas servis aujourd’hui',
  'Meals served on': 'Repas servis le',
  'Meal history': 'Historique des repas',
  'No bills yet.': 'Aucune facture pour le moment.',
  'No payments yet.': 'Aucun paiement pour le moment.',
  'Monthly bills': 'Factures mensuelles',
  'Payment history': 'Historique des paiements',
  'My profile': 'Mon profil',
  'Registration details': 'Détails de l’inscription',
  'Contact the dining office to change these.': 'Contactez le service de restauration pour les modifier.',
  'Contact and photo': 'Coordonnées et photo',
  'Profile saved.': 'Profil enregistré.',
  'Meal QR code': 'Code QR du repas',
  'My meal QR code': 'Mon code QR de repas',
  'Show this at the cafeteria counter. Staff scan it for each lunch and dinner.': 'Présentez-le au comptoir de la cafétéria. Le personnel le scanne pour chaque déjeuner et dîner.',
  'No QR code yet': 'Aucun code QR pour le moment',
  'Show at counter': 'Afficher au comptoir',
  'Download': 'Télécharger',
  'Print': 'Imprimer',
  'Show QR code full screen': 'Afficher le code QR en plein écran',
  'QR code full screen': 'Code QR en plein écran',
  'Turn your screen brightness up for faster scanning.': 'Augmentez la luminosité de votre écran pour faciliter le scan.',
  'Meal pass': 'Titre de repas',
  'Personal pass. Do not share.': 'Titre personnel. Ne le partagez pas.',
  'Details': 'Détails',
  'Registrations, revenue, unpaid balances, meals and attendance for a month.': 'Inscriptions, recettes, soldes impayés, repas et présences du mois.',
  'Every student bill for a month with amounts, balances and status.': 'Toutes les factures étudiantes du mois, avec montants, soldes et statuts.',
  'Each meal served in a date range.': 'Chaque repas servi pendant une période.',
  'Per-student attendance over a date range.': 'Présence par étudiant sur une période.',
  'Preview a report, then download it as PDF or CSV (opens in Excel).': 'Consultez un rapport, puis téléchargez-le au format PDF ou CSV (compatible avec Excel).',
  'Monthly summary': 'Résumé mensuel',
  'PDF': 'PDF',
  'CSV': 'CSV',
  'Total registered students': 'Nombre total d’étudiants inscrits',
  'Total active students': 'Nombre total d’étudiants actifs',
  'Total amount billed': 'Montant total facturé',
  'Total revenue collected': 'Recettes totales encaissées',
  'Total unpaid amount': 'Montant total impayé',
  'Students fully paid': 'Étudiants ayant tout payé',
  'Students partially paid': 'Étudiants ayant payé partiellement',
  'Students unpaid': 'Étudiants impayés',
  'Students overdue': 'Étudiants en retard de paiement',
  'Total lunches served': 'Nombre total de déjeuners servis',
  'Total dinners served': 'Nombre total de dîners servis',
  'Total meals served': 'Nombre total de repas servis',
  'Average attendance': 'Présence moyenne',
  'Rows': 'Lignes',
  'Monthly report': 'Rapport mensuel',
  'Payments and balances': 'Paiements et soldes',
  'Meals served, and every scan attempt including refusals.': 'Repas servis et toutes les tentatives de scan, y compris les refus.',
  'Attendance is recorded automatically each time a meal is approved at the scanner.': 'La présence est enregistrée automatiquement chaque fois qu’un repas est validé au scanner.',
  'Who did what and when: sign-ins, approvals, payments, refunds, scans, and settings changes. Entries cannot be edited.': 'Qui a fait quoi et quand : connexions, validations, paiements, remboursements, scans et modifications des paramètres. Les entrées ne peuvent pas être modifiées.',
  'Organization creation, status changes, and destructive reset actions.': 'Création d’organisation, changements de statut et réinitialisations irréversibles.',
  'Password changed. Other devices have been signed out.': 'Mot de passe modifié. Les autres appareils ont été déconnectés.',
  'Settings saved.': 'Paramètres enregistrés.',
  'Changes take effect immediately and are recorded in the audit log.': 'Les modifications prennent effet immédiatement et sont consignées dans le journal d’audit.',
  'Institution': 'Établissement',
  'Meal times': 'Horaires des repas',
  'Scans outside these windows are refused. Switch a meal off to stop serving it (e.g. holidays).': 'Les scans en dehors de ces horaires sont refusés. Désactivez un repas pour interrompre le service (par exemple pendant les vacances).',
  'Starts': 'Début',
  'Ends': 'Fin',
  'Reminders and notifications': 'Rappels et notifications',
  'QR codes and scanners': 'Codes QR et scanners',
  'Registered students, their status and this month’s payment.': 'Étudiants inscrits, leur statut et leur paiement du mois.',
  'Monthly bills, balances and recorded payments.': 'Factures mensuelles, soldes et paiements enregistrés.',
  'Monthly payment plans': 'Forfaits de paiement mensuels',
  'Each month’s bill. Creating a plan bills every approved and active student at their meal plan’s fee.': 'Facture de chaque mois. La création d’un forfait facture chaque étudiant approuvé et actif selon le tarif de son forfait repas.',
  'Meal plan types': 'Types de forfaits repas',
  'What students can sign up for, and the monthly fee.': 'Forfaits auxquels les étudiants peuvent s’inscrire et frais mensuels.',
  'New monthly payment plan': 'Nouveau forfait de paiement mensuel',
  'New meal plan type': 'Nouveau type de forfait repas',
  'New meal plan': 'Nouveau forfait repas',
  'Plan updated.': 'Forfait mis à jour.',
  'Meal plan saved. New fees apply to months created from now on.': 'Forfait repas enregistré. Les nouveaux tarifs s’appliquent aux mois créés à partir de maintenant.',
  'Send a notification': 'Envoyer une notification',
  'Message': 'Message',
  'All notifications marked as read.': 'Toutes les notifications ont été marquées comme lues.',
  'This session': 'Cette session',
  'Your last scans on this device': 'Vos derniers scans sur cet appareil',
  'Input method': 'Mode de saisie',
  'Mute sounds': 'Désactiver les sons',
  'Turn sounds on': 'Activer les sons',
  'Scan failed': 'Échec du scan',
  'Meal recorded': 'Repas enregistré',
  'This month': 'Ce mois-ci',
  'Latest scans': 'Derniers scans',
  'View all': 'Tout afficher',
  'History': 'Historique',
  'Registration under review': 'Inscription en cours d’examen',
  'The dining office is reviewing your registration. You will get a notification when it is approved.': 'Le service de restauration examine votre inscription. Vous recevrez une notification lorsqu’elle sera approuvée.',
  'Approved: pay to activate': 'Approuvé : payez pour activer le compte',
  'Pay your first month at the dining office or by mobile money. Your QR code appears as soon as the payment is recorded.': 'Payez votre premier mois au service de restauration ou par paiement mobile. Votre code QR apparaîtra dès que le paiement sera enregistré.',
  'You cannot be served meals right now. Please contact the dining office.': 'Vous ne pouvez pas recevoir de repas pour le moment. Veuillez contacter le service de restauration.',
  'Language': 'Langue',
  'English': 'English',
  'Français': 'Français',
  'Password reset': 'Réinitialisation du mot de passe',
  'New temporary password:': 'Nouveau mot de passe temporaire :',
  '(shown once).': '(affiché une seule fois).',
  'Approved, waiting for payment': 'Approuvé, en attente de paiement',
  'The account becomes active and the QR code is issued automatically when this month is fully paid.': 'Le compte devient actif et le code QR est créé automatiquement lorsque le mois est entièrement payé.',
  'Last 60 days': '60 derniers jours',
  'Unknown': 'Inconnu',
  'Select an active organization and try again.': 'Sélectionnez une organisation active et réessayez.',
  'Missing request header. Reload the page and try again.': 'En-tête de requête manquant. Rechargez la page et réessayez.',
  'Something went wrong on the server.': 'Une erreur est survenue sur le serveur.',
  'Some fields need attention.': 'Certains champs doivent être vérifiés.',
  'Request failed': 'La requête a échoué',
  'Passwords do not match': 'Les mots de passe ne correspondent pas',
  'University Dining Services · Academic year 2026/2027': 'Service de restauration universitaire · Année universitaire 2026/2027',
  'New student?': 'Nouvel étudiant ?',
  'Mark all as read': 'Tout marquer comme lu',
  'You have no notifications.': 'Vous n’avez aucune notification.',
  'Default location': 'Lieu par défaut',
  'Open scanner': 'Ouvrir le scanner',
  'Review registrations': 'Examiner les inscriptions',
  'Create it under Payments → Monthly plans so students can be billed and served.': 'Créez-le dans Paiements → Forfaits mensuels afin de facturer les étudiants et de leur servir des repas.',
  'No entries match.': 'Aucune entrée correspondante.',
  'System': 'Système',
  'Action': 'Action',
  'Record': 'Enregistrement',
  'IP': 'IP',
  'Sort': 'Trier',
  'Newest first': 'Plus récent',
  'Oldest first': 'Plus ancien',
  'Student name': 'Nom de l’étudiant',
  'All results': 'Tous les résultats',
  'Unknown code': 'Code inconnu',
  'Students who have not fully paid a month': 'Étudiants n’ayant pas entièrement payé un mois',
  'All active students': 'Tous les étudiants actifs',
  'All staff': 'Tout le personnel',
  'Send': 'Envoyer',
  'Send notification': 'Envoyer une notification',
  'Reminders run automatically every hour: due-soon and overdue notices are sent once per month. Email and SMS are in mock mode until credentials are set in': 'Les rappels sont envoyés automatiquement chaque heure : les avis d’échéance et de retard ne sont envoyés qu’une fois par mois. Le courriel et les SMS sont simulés tant que les identifiants ne sont pas configurés dans',
  'Channel': 'Canal',
  'Recipient': 'Destinataire',
  'Delivery': 'Livraison',
  'Read': 'Lu',
  'Unread': 'Non lu',
  'State': 'État',
  'Available': 'Disponible',
  'Retired': 'Retiré',
  'New plan type': 'Nouveau type de forfait',
  'New plan': 'Nouveau forfait',
  'Plan': 'Forfait',
  'Method': 'Mode de paiement',
  'Balance': 'Solde',
  'Due': 'Dû',
  'Payment': 'Paiement',
  'Amount due': 'Montant dû',
  'Reference': 'Référence',
  'Adjust': 'Ajuster',
  'No bill for the current month. Students are billed once approved and a monthly plan exists.': 'Aucune facture pour le mois en cours. Les étudiants sont facturés après approbation et la création d’un forfait mensuel.',
  'Use this if the student lost their phone or the code may have been shared. The current code stops working immediately.': 'À utiliser si l’étudiant a perdu son téléphone ou si le code a pu être partagé. Le code actuel cessera immédiatement de fonctionner.',
  'Regenerate QR code': 'Régénérer le code QR',
  'Regenerate': 'Régénérer',
  'All students': 'Tous les étudiants',
  'Edit student': 'Modifier l’étudiant',
  'Student details saved.': 'Les informations de l’étudiant ont été enregistrées.',
  'No bill yet.': 'Aucune facture pour le moment.',
  'No meal plan for': 'Aucun forfait repas pour',
  'Add student': 'Ajouter un étudiant',
  'Done': 'Terminé',
  'Temporary password': 'Mot de passe temporaire',
  'Pending review': 'En attente d’examen',
  'Any': 'N’importe lequel',
  'Meal plan': 'Forfait repas',
  'Name A–Z': 'Nom A–Z',
  'Name Z–A': 'Nom Z–A',
  'Newest registered': 'Inscriptions récentes',
  'Faculty / program': 'Faculté / programme',
  'This month’s payment.': 'Paiement de ce mois-ci.',
  'New location': 'Nouveau lieu',
  'Add location': 'Ajouter un lieu',
  'Discard': 'Annuler les modifications',
  'Save settings': 'Enregistrer les paramètres',
  'Name': 'Nom',
  'Academic year': 'Année universitaire',
  'Default due day of month': 'Jour d’échéance par défaut du mois',
  'Default grace period (days)': 'Délai de grâce par défaut (jours)',
  'Allow meals when a month is only partially paid': 'Autoriser les repas si le mois n’est que partiellement payé',
  'Remind before due date (days, comma-separated)': 'Rappel avant l’échéance (jours, séparés par des virgules)',
  'Notify students in the app when a meal is recorded': 'Notifier les étudiants dans l’application lorsqu’un repas est enregistré',
  'New QR codes are valid for (days)': 'Durée de validité des nouveaux codes QR (jours)',
  'Scanner locations': 'Emplacements des scanners',
  'Type': 'Type',
  'No scans yet.': 'Aucun scan pour le moment.',
  'Clear for next student': 'Effacer pour l’étudiant suivant',
  'Starting camera…': 'Démarrage de la caméra…',
  'Lunches today': 'Déjeuners aujourd’hui',
  'Dinners today': 'Dîners aujourd’hui',
  'Scan a QR code': 'Scanner un code QR',
  'Keep this box selected. A USB or Bluetooth scanner types the code and presses Enter for you.': 'Gardez ce champ sélectionné. Un lecteur USB ou Bluetooth saisit le code et appuie sur Entrée.',
  'Check': 'Vérifier',
  'Location': 'Emplacement',
  'Automatic (by time)': 'Automatique (selon l’heure)',
  'Ready to scan': 'Prêt à scanner',
  'The verdict appears here in full colour: green to serve, orange to stop, red to refuse.': 'Le résultat s’affiche ici en couleur : vert pour servir, orange pour attendre, rouge pour refuser.',
  'Total': 'Total',
  'Lunches': 'Déjeuners',
  'Dinners': 'Dîners',
  'No meals recorded yet.': 'Aucun repas enregistré pour le moment.',
  'Newer': 'Plus récents',
  'Older': 'Plus anciens',
  'Report': 'Rapport',
  'Page': 'Page',
  'Rows per page': 'Lignes par page',
  'Show': 'Afficher',
  'Rate': 'Taux',
  'Meal': 'Repas',
  'Date range': 'Période',
  'Daily': 'Quotidien',
  'Summary': 'Résumé',
  'Payment of': 'Paiement de',
  'recorded for': 'enregistré pour',
  'Account created.': 'Compte créé.',
  'Account updated.': 'Compte mis à jour.',
  'Organization data reset. The action is recorded in the platform audit log.': 'Les données de l’organisation ont été réinitialisées. L’action est consignée dans le journal d’audit de la plateforme.',
  'Organization activated.': 'Organisation activée.',
  'Organization deactivated.': 'Organisation désactivée.',
  'New QR code issued. The old one no longer works.': 'Un nouveau code QR a été créé. L’ancien ne fonctionne plus.',
  'This payment was already recorded.': 'Ce paiement a déjà été enregistré.',
  'The month’s balance goes back up, and the student may lose meal access.': 'Le solde du mois augmente à nouveau et l’étudiant pourrait perdre l’accès aux repas.',
  'New student? Register for a meal plan': 'Nouvel étudiant ? Inscrivez-vous à un forfait repas',
  'Today\'s meals': 'Repas du jour',
  'Payments · today is': 'Paiements · aujourd’hui, nous sommes le',
  'No payment plan for': 'Aucun forfait de paiement pour',
  'This month’s meals': 'Repas de ce mois-ci',
  'This student has no bill for this month.': 'Cet étudiant n’a pas de facture pour ce mois.',
  'Refused': 'Refusé',
  'Camera': 'Caméra',
  'Keyboard': 'Clavier',
  'Position': 'Poste',
  'e.g. Scanner': 'p. ex. Scanner',
  'e.g. north-campus': 'p. ex. campus-nord',
  'e.g. Phone stolen': 'p. ex. téléphone volé',
  'e.g. BSc Computer Science': 'p. ex. licence en informatique',
  'e.g. MP240915XYZ': 'p. ex. MP240915XYZ',
  'Error': 'Erreur',
  'Male': 'Homme',
  'Female': 'Femme',
  'Other': 'Autre',
  'Prefer not to say': 'Préfère ne pas répondre',
  'Cash': 'Espèces',
  'Mobile money': 'Paiement mobile',
  'Bank transfer': 'Virement bancaire',
  'Card': 'Carte',
  'Upload': 'Téléverser',
  'Record a payment': 'Enregistrer un paiement',
  'Amount (RWF)': 'Montant (RWF)',
  'Payment date': 'Date du paiement',
  'Mobile money / bank reference. The same reference cannot be recorded twice.': 'Référence de paiement mobile ou bancaire. Une même référence ne peut pas être enregistrée deux fois.',
  'Notes': 'Notes',
  'Adjust amount due': 'Ajuster le montant dû',
  'Registration date': 'Date d’inscription',
  'Close menu': 'Fermer le menu',
  'Open menu': 'Ouvrir le menu',
  'No students match.': 'Aucun étudiant correspondant.',
  'Before': 'Avant',
  'After': 'Après',
  'Total meals': 'Total des repas',
  'No meals in this range.': 'Aucun repas pour cette période.',
  'No scan attempts match.': 'Aucune tentative de scan correspondante.',
  'No bills match.': 'Aucune facture correspondante.',
  'Paid from': 'Payé à partir du',
  'Paid to': 'Payé jusqu’au',
  'No payments match.': 'Aucun paiement correspondant.',
  'Each month': 'Chaque mois',
  'No monthly plans yet.': 'Aucun forfait mensuel pour le moment.',
  'Due date': 'Date d’échéance',
  'Must fall inside the month': 'Doit se situer dans le mois',
  'Grace period (days)': 'Délai de grâce (jours)',
  'After due date + grace, unpaid bills become overdue and meals are refused': 'Après l’échéance et le délai de grâce, les factures impayées passent en retard et les repas sont refusés',
  'Plan is open (meals can be served against it)': 'Le forfait est actif (des repas peuvent être servis)',
  'Reason for change (optional)': 'Motif de la modification (facultatif)',
  'Code': 'Code',
  'Short uppercase code, e.g. WEEKDAY': 'Code court en majuscules, p. ex. SEMAINE',
  'Monthly fee (RWF)': 'Frais mensuels (RWF)',
  'Includes lunch': 'Inclut le déjeuner',
  'Includes dinner': 'Inclut le dîner',
  'Available for new registrations': 'Disponible pour les nouvelles inscriptions',
  'No data for this selection.': 'Aucune donnée pour cette sélection.',
  'Currency': 'Devise',
  'Display only': 'Affichage uniquement',
  'Time zone': 'Fuseau horaire',
  'Meal times and dates use this zone': 'Les horaires des repas et les dates utilisent ce fuseau horaire',
  'Serving': 'Service',
  'Repeat overdue reminders every (days)': 'Répéter les rappels de retard tous les (jours)',
  'Reason for change (optional, saved in audit log)': 'Motif de la modification (facultatif, enregistré dans le journal d’audit)',
  'No payments recorded.': 'Aucun paiement enregistré.',
  'Recent meals': 'Repas récents',
  'No meals yet.': 'Aucun repas pour le moment.',
  'Internal ID': 'Identifiant interne',
  'Registered': 'Inscrit',
  'Last sign-in': 'Dernière connexion',
  'Initial status': 'Statut initial',
  'Approved students are billed and become active once they pay.': 'Les étudiants approuvés sont facturés et deviennent actifs après leur paiement.',
  'Registered students, their status and this month': 'Étudiants inscrits, leur statut et leur paiement du mois',
  'Sort by': 'Trier par',
  'No students match these filters.': 'Aucun étudiant ne correspond à ces filtres.',
  'Administrator and cafeteria staff accounts. Student accounts are managed under Students.': 'Comptes des administrateurs et du personnel de la cafétéria. Les comptes étudiants sont gérés dans la section Étudiants.',
  'Staff number': 'Numéro du personnel',
  'Leave empty to generate': 'Laisser vide pour générer',
  'Leave empty to generate a temporary one': 'Laisser vide pour générer un mot de passe temporaire',
  'Account is active (unticking signs them out immediately)': 'Le compte est actif (le désactiver déconnecte immédiatement la personne)',
  'Current password': 'Mot de passe actuel',
  'New password': 'Nouveau mot de passe',
  'Confirm new password': 'Confirmer le nouveau mot de passe',
  'No platform actions have been recorded.': 'Aucune action de la plateforme n’a été enregistrée.',
  'No organizations have been created.': 'Aucune organisation n’a été créée.',
  'Organization name': 'Nom de l’organisation',
  'Organization slug': 'Nom technique de l’organisation',
  'Used to identify the organization at sign-in': 'Utilisé pour identifier l’organisation lors de la connexion',
  'First administrator name': 'Nom du premier administrateur',
  'First administrator email': 'Courriel du premier administrateur',
  'Administrator phone': 'Téléphone de l’administrateur',
  'Initial password': 'Mot de passe initial',
  'Leave empty to generate a temporary password': 'Laisser vide pour générer un mot de passe temporaire',
  'No meals served yet today.': 'Aucun repas servi aujourd’hui.',
  'Search name or student ID': 'Rechercher par nom ou numéro étudiant',
  'Your monthly bills and every payment recorded by the dining office.': 'Vos factures mensuelles et tous les paiements enregistrés par le service de restauration.',
  'Emergency contact name': 'Nom de la personne à contacter en cas d’urgence',
  'Emergency contact phone': 'Téléphone de la personne à contacter en cas d’urgence',
  'When': 'Quand',
  'User': 'Utilisateur',
  'One student': 'Un étudiant',
  'Run reminders now': 'Lancer les rappels maintenant',
  'All meals': 'Tous les repas',
  'All months': 'Tous les mois',
  'All faculties': 'Toutes les facultés',
  'All plans': 'Tous les forfaits',
  'Total due': 'Total dû',
  'Collected': 'Encaissé',
  'Outstanding': 'Impayé',
  'Largest balance': 'Solde le plus élevé',
  'Pay': 'Payer',
  'Newest': 'Plus récent',
  'Largest': 'Le plus élevé',
  'New month': 'Nouveau mois',
  'Create and bill students': 'Créer et facturer les étudiants',
  'Issue new code': 'Créer un nouveau code',
  'Save changes': 'Enregistrer les modifications',
  'Shown once. Give it to the student; they should change it after signing in.': 'Affiché une seule fois. Remettez-le à l’étudiant, qui devra le modifier après s’être connecté.',
  'Shown once. Ask them to change it after signing in.': 'Affiché une seule fois. Demandez à l’utilisateur de le modifier après s’être connecté.',
  'Deactivated': 'Désactivé',
  '(you)': '(vous)',
  'Administrator': 'Administrateur',
  'Role': 'Rôle',
  'Time': 'Heure',
  'Hello,': 'Bonjour,',
  'My QR code': 'Mon code QR',
  'Show my QR code': 'Afficher mon code QR',
  'This code is personal. Anyone holding it could eat on your plan, so do not share screenshots. If your phone is lost, ask the dining office to issue a new code; the old one stops working at once.': 'Ce code est personnel. Toute personne qui le détient pourrait utiliser votre forfait repas : ne partagez pas de capture d’écran. Si vous perdez votre téléphone, demandez un nouveau code au service de restauration ; l’ancien sera immédiatement désactivé.',
  'Students, payments, meals, attendance, QR tokens, notifications and this organization’s audit history will be deleted. Organization administrators, staff, plans and settings will remain. A platform audit record will be retained.': 'Les étudiants, paiements, repas, présences, jetons QR, notifications et l’historique d’audit de cette organisation seront supprimés. Les administrateurs, le personnel, les forfaits et les paramètres seront conservés. Une trace sera gardée dans le journal d’audit de la plateforme.',
  'Meals, payments, and student records for this organization will be cleared.': 'Les repas, paiements et dossiers étudiants de cette organisation seront effacés.',
  'Email and SMS are in mock mode until credentials are set in': 'Les courriels et SMS sont simulés tant que les identifiants ne sont pas configurés dans',
  'In app': 'Dans l’application',
  'In the app': 'Dans l’application',
  'Send to': 'Envoyer à',
  'Title': 'Titre',
  'Channels': 'Canaux',
  'SMS and email are simulated (logged) until provider credentials are configured.': 'Les SMS et courriels sont simulés (journalisés) tant que les identifiants du fournisseur ne sont pas configurés.',
  'No notifications match.': 'Aucune notification correspondante.',
  'Payment reminders, overdue notices, approvals and messages sent to students and staff.': 'Rappels de paiement, avis de retard, validations et messages envoyés aux étudiants et au personnel.',
  'Reminders run automatically every hour: before the due date, when a payment becomes overdue (then every few days), and near month end when next month is not yet paid. SMS and email are in mock mode until credentials are set in': 'Les rappels sont exécutés automatiquement chaque heure : avant l’échéance, lorsqu’un paiement est en retard (puis tous les quelques jours) et vers la fin du mois si le mois suivant n’est pas payé. Les SMS et courriels sont simulés tant que les identifiants ne sont pas configurés dans',
  'Email or password is incorrect.': 'Le courriel ou le mot de passe est incorrect.',
  'This account has been deactivated. Contact the dining office.': 'Ce compte a été désactivé. Contactez le service de restauration.',
  'Your registration was not approved. Contact the dining office.': 'Votre inscription n’a pas été approuvée. Contactez le service de restauration.',
  'Current password is incorrect.': 'Le mot de passe actuel est incorrect.',
  'Choose a password you have not used here before.': 'Choisissez un mot de passe que vous n’avez pas déjà utilisé ici.',
  'You cannot deactivate your own account or change your own role.': 'Vous ne pouvez pas désactiver votre propre compte ni modifier votre rôle.',
  'Choose an available meal plan.': 'Choisissez un forfait repas disponible.',
  'New students start as pending or approved.': 'Les nouveaux étudiants commencent avec le statut « en attente » ou « approuvé ».',
  'A plan must include lunch, dinner, or both.': 'Un forfait doit inclure le déjeuner, le dîner ou les deux.',
  'Due date must fall inside the plan month.': 'La date d’échéance doit se situer dans le mois du forfait.',
  'Give a reason when deactivating, suspending or rejecting a student.': 'Indiquez un motif pour désactiver, suspendre ou refuser un étudiant.',
  'Invalid settings payload.': 'Les paramètres fournis sont invalides.',
  'The default organization cannot be deactivated.': 'L’organisation par défaut ne peut pas être désactivée.',
  'Confirmation must match the organization slug.': 'La confirmation doit correspondre au nom technique de l’organisation.',
  'This student has no active QR code. Codes are issued when the account becomes active.': 'Cet étudiant n’a pas de code QR actif. Un code est émis lorsque le compte devient actif.',
  'Only active students can be issued a QR code.': 'Un code QR ne peut être émis que pour un étudiant actif.',
  'Invalid Idempotency-Key header.': 'L’en-tête Idempotency-Key est invalide.',
  'Invalid id.': 'Identifiant invalide.',
  'Your QR code appears once your account is active (after your first monthly payment is recorded).': 'Votre code QR apparaîtra lorsque votre compte sera actif (après l’enregistrement de votre premier paiement mensuel).',
  'Use YYYY-MM': 'Utilisez AAAA-MM',
  'Enter a valid phone number, e.g. +250 788 123 456': 'Saisissez un numéro de téléphone valide, p. ex. +250 788 123 456',
  'Enter a valid email address': 'Saisissez une adresse courriel valide',
  'Use at least 8 characters': 'Utilisez au moins 8 caractères',
  'Whole RWF only': 'Montant en RWF entier uniquement',
  'Must be more than 0': 'Doit être supérieur à 0',
  'Give a short reason (at least 3 characters)': 'Indiquez un motif court (au moins 3 caractères)',
  'Photo is too large (max ~200 KB after resizing)': 'La photo est trop volumineuse (maximum ~200 Ko après redimensionnement)',
  'Photo must be a PNG, JPEG or WebP image': 'La photo doit être au format PNG, JPEG ou WebP',
  'Letters, numbers and dashes only (4–20)': 'Lettres, chiffres et tirets uniquement (4 à 20 caractères)',
  'Enter your password': 'Saisissez votre mot de passe',
  'Reference: 4–40 letters, numbers, - _ / .': 'Référence : 4 à 40 lettres, chiffres et caractères - _ / .',
  'A transaction reference is required for non-cash payments': 'Une référence de transaction est obligatoire pour les paiements autres qu’en espèces',
  'Use 3-80 lowercase letters, numbers or hyphens.': 'Utilisez de 3 à 80 lettres minuscules, chiffres ou traits d’union.',
  'Choose the month': 'Choisissez le mois',
  'Choose a student': 'Choisissez un étudiant',
  '"From" must be on or before "To"': '« Du » doit être antérieur ou égal à « Au »',
  'Student not found.': 'Étudiant introuvable.',
  'User not found.': 'Utilisateur introuvable.',
  'Organization not found.': 'Organisation introuvable.',
  'Payment plan not found.': 'Forfait de paiement introuvable.',
  'Meal plan not found.': 'Forfait repas introuvable.',
  'Billing record not found.': 'Facture introuvable.',
  'Payment not found.': 'Paiement introuvable.',
  'Payment date cannot be in the future.': 'La date du paiement ne peut pas être dans le futur.',
  'There is no payment plan for': 'Aucun forfait de paiement pour',
  'Create it under Payments > Monthly plans first.': 'Créez-le d’abord dans Paiements > Forfaits mensuels.',
  'Amount exceeds the remaining balance of': 'Le montant dépasse le solde restant de',
  'Refund a payment first.': 'Remboursez d’abord un paiement.',
  'Full name *': 'Nom complet *',
  'Full name': 'Nom complet',
  'Student ID *': 'Numéro étudiant *',
  'Student ID': 'Numéro étudiant',
  'Student ID * As printed on the student card, e.g. 2025CS001': 'Numéro étudiant * Comme indiqué sur la carte étudiante, p. ex. 2025CS001',
  'As printed on the student card, e.g. 2025CS001': 'Comme indiqué sur la carte étudiante, p. ex. 2025CS001',
  'Email *': 'Courriel *',
  'Phone *': 'Téléphone *',
  'Phone': 'Téléphone',
  'e.g. +250 788 123 456': 'p. ex. +250 788 123 456',
  'Gender *': 'Genre *',
  'Gender': 'Genre',
  'Faculty / department *': 'Faculté / département *',
  'Faculty / department': 'Faculté / département',
  'Program / course *': 'Programme / filière *',
  'Year of study *': 'Année d’études *',
  'Year of study': 'Année d’études',
  'Monthly meal plan *': 'Forfait repas mensuel *',
  'Monthly meal plan': 'Forfait repas mensuel',
  '/month': '/mois',
  'Contact name': 'Nom du contact',
  'Contact phone': 'Téléphone du contact',
  'Confirm password *': 'Confirmer le mot de passe *',
  'Password * At least 8 characters with letters and a number': 'Mot de passe * Au moins 8 caractères, avec des lettres et un chiffre',
  'Full board (lunch + dinner)': 'Pension complète (déjeuner + dîner)',
  'Lunch only': 'Déjeuner uniquement',
  'Dinner only': 'Dîner uniquement',
  'January': 'janvier',
  'February': 'février',
  'March': 'mars',
  'April': 'avril',
  'May': 'mai',
  'June': 'juin',
  'July': 'juillet',
  'August': 'août',
  'September': 'septembre',
  'October': 'octobre',
  'November': 'novembre',
  'December': 'décembre',
};

const ATTRIBUTE_NAMES = ['aria-label', 'aria-description', 'placeholder', 'title', 'alt'];
const originalText = new WeakMap();
const translatedText = new WeakMap();
const originalAttributes = new WeakMap();
const translatedAttributes = new WeakMap();

function translate(value, language) {
  if (language !== 'fr') return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  let result = FR[trimmed];
  if (!result) {
    let match = trimmed.match(/^Page (\d+) of (\d+)$/);
    if (match) result = `Page ${match[1]} sur ${match[2]}`;
    match = trimmed.match(/^(\d+) unread$/);
    if (!result && match) result = `${match[1]} non lu${match[1] === '1' ? '' : 's'}`;
    match = trimmed.match(/^(\d+) rows$/);
    if (!result && match) result = `${match[1]} lignes`;
    match = trimmed.match(/^Showing (\d+)–(\d+) of (\d+)$/);
    if (!result && match) result = `Affichage de ${match[1]}–${match[2]} sur ${match[3]}`;
    match = trimmed.match(/^Sent to (\d+) recipient(s?)\.$/);
    if (!result && match) result = `Envoyé à ${match[1]} destinataire${match[1] === '1' ? '' : 's'}.`;
    match = trimmed.match(/^Payment of (.+) recorded for (.+)\.$/);
    if (!result && match) result = `Paiement de ${match[1]} enregistré pour ${match[2]}.`;
    match = trimmed.match(/^(.+) created and (\d+) students billed\.$/);
    if (!result && match) result = `${match[1]} créé et ${match[2]} étudiants facturés.`;
    match = trimmed.match(/^(\d+) students?$/);
    if (!result && match) result = `${match[1]} étudiant${match[1] === '1' ? '' : 's'}`;
    match = trimmed.match(/^(\d+)% over (\d+) day\(s\)$/);
    if (!result && match) result = `${match[1]} % sur ${match[2]} jour${match[2] === '1' ? '' : 's'}`;
    match = trimmed.match(/^Reminders checked: (\d+) due-soon, (\d+) overdue, (\d+) expiring\. Students already reminded are skipped\.$/);
    if (!result && match) result = `Rappels vérifiés : ${match[1]} à échéance proche, ${match[2]} en retard, ${match[3]} arrivant à expiration. Les étudiants déjà avisés sont ignorés.`;
    match = trimmed.match(/^Too many failed attempts\. Try again after (.+)\.$/);
    if (!result && match) result = `Trop de tentatives échouées. Réessayez après ${match[1]}.`;
    match = trimmed.match(/^A (.+) student cannot be moved to (.+)\.$/);
    if (!result && match) result = `Un étudiant ${translate(match[1], language).toLowerCase()} ne peut pas passer au statut ${translate(match[2], language).toLowerCase()}.`;
    match = trimmed.match(/^Payments can only be recorded for approved or active students\. This student is (.+)\.$/);
    if (!result && match) result = `Les paiements ne peuvent être enregistrés que pour les étudiants approuvés ou actifs. Le statut de cet étudiant est : ${translate(match[1], language).toLowerCase()}.`;
    match = trimmed.match(/^There is no payment plan for (.+)\. Create it under Payments > Monthly plans first\.$/);
    if (!result && match) result = `Aucun forfait de paiement n’existe pour ${match[1]}. Créez-le d’abord dans Paiements > Forfaits mensuels.`;
    match = trimmed.match(/^Amount exceeds the remaining balance of (.+) for (.+)\.$/);
    if (!result && match) result = `Le montant dépasse le solde restant de ${match[1]} pour ${match[2]}.`;
    match = trimmed.match(/^Amount due cannot be less than what has already been paid \((.+)\)\. Refund a payment first\.$/);
    if (!result && match) result = `Le montant dû ne peut pas être inférieur au montant déjà payé (${match[1]}). Remboursez d’abord un paiement.`;
    match = trimmed.match(/^(.+) · ([\d,]+) RWF\/month$/);
    if (!result && match) {
      const plan = FR[match[1]] || match[1];
      const fee = Number(match[2].replace(/,/g, '')).toLocaleString('fr-FR');
      result = `${plan} · ${fee} RWF/mois`;
    }
    match = trimmed.match(/^Year (\d+)$/);
    if (!result && match) result = `Année ${match[1]}`;
    match = trimmed.match(/^Managing (.+)$/);
    if (!result && match) result = `Gestion de ${match[1]}`;
    match = trimmed.match(/^Administration · (.+)$/);
    if (!result && match) result = `Administration · ${match[1]}`;
    match = trimmed.match(/^Monthly report: (.+)$/);
    if (!result && match) result = `Rapport mensuel : ${match[1]}`;
    match = trimmed.match(/^Meals served on (.+)$/);
    if (!result && match) result = `Repas servis le ${match[1]}`;
    match = trimmed.match(/^(\d+) meals recorded$/);
    if (!result && match) result = `${match[1]} repas enregistrés`;
    match = trimmed.match(/^(\d+) registrations? waiting for approval$/);
    if (!result && match) result = `${match[1]} inscription${match[1] === '1' ? '' : 's'} en attente d’approbation`;
    match = trimmed.match(/^Payment status, (.+)$/);
    if (!result && match) result = `Statut des paiements, ${match[1]}`;
    match = trimmed.match(/^(.+) · today is (.+)$/);
    if (!result && match) result = `${match[1]} · aujourd’hui, nous sommes le ${match[2]}`;
    match = trimmed.match(/^Paid \((.+)\)$/);
    if (!result && match) result = `Payé (${match[1]})`;
    match = trimmed.match(/^of (\d+) billed$/);
    if (!result && match) result = `sur ${match[1]} facturés`;
    match = trimmed.match(/^(\d+) new in 30 days$/);
    if (!result && match) result = `${match[1]} nouveaux en 30 jours`;
    match = trimmed.match(/^(\d+) inactive or suspended$/);
    if (!result && match) result = `${match[1]} inactifs ou suspendus`;
    match = trimmed.match(/^(\d+) partial$/);
    if (!result && match) result = `${match[1]} paiements partiels`;
    match = trimmed.match(/^(\d+) awaiting first payment$/);
    if (!result && match) result = `${match[1]} en attente du premier paiement`;
    match = trimmed.match(/^(\d+) this month$/);
    if (!result && match) result = `${match[1]} ce mois-ci`;
    match = trimmed.match(/^(\d+) of (\d+) eligible$/);
    if (!result && match) result = `${match[1]} sur ${match[2]} admissibles`;
    match = trimmed.match(/^(\d+) students?$/);
    if (!result && match) result = `${match[1]} étudiant${match[1] === '1' ? '' : 's'}`;
    match = trimmed.match(/^No payment plan for (.+)$/);
    if (!result && match) result = `Aucun forfait de paiement pour ${match[1]}`;
    match = trimmed.match(/^Refund (.+) \((.+)\) for (.+)\? The month's balance goes back up, and the student may lose meal access\.$/);
    if (!result && match) result = `Rembourser ${match[1]} (${match[2]}) pour ${match[3]} ? Le solde du mois augmente à nouveau et l’étudiant pourrait perdre l’accès aux repas.`;
    match = trimmed.match(/^Account (.+)$/);
    if (!result && match) result = `Compte ${translate(match[1], language).toLowerCase()}`;
  }
  if (!result) result = trimmed;
  const monthMap = {
    Jan: 'janv.', Feb: 'févr.', Mar: 'mars', Apr: 'avr.', May: 'mai', Jun: 'juin',
    Jul: 'juil.', Aug: 'août', Sep: 'sept.', Oct: 'oct.', Nov: 'nov.', Dec: 'déc.',
  };
  result = result.replace(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/g, (month) => FR[month])
    .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, (month) => monthMap[month]);
  result = result.replace(/\b(\d{1,3}(?:,\d{3})+)\b/g, (number) => Number(number.replace(/,/g, '')).toLocaleString('fr-FR'));
  if (result === trimmed) return value;
  const leading = value.match(/^\s*/)?.[0] || '';
  const trailing = value.match(/\s*$/)?.[0] || '';
  return `${leading}${result}${trailing}`;
}

export function translateText(value, language) {
  return translate(value, language);
}

function updateText(node, language, force = false) {
  const current = node.nodeValue;
  if (!force && current === translatedText.get(node)) return;
  const source = force ? originalText.get(node) ?? current : current;
  originalText.set(node, source);
  const next = translate(source, language);
  translatedText.set(node, next);
  if (next !== current) node.nodeValue = next;
}

function updateAttribute(element, name, language, force = false) {
  const current = element.getAttribute(name);
  if (current === null) return;
  let values = originalAttributes.get(element);
  if (!values) {
    values = new Map();
    originalAttributes.set(element, values);
  }
  let translated = translatedAttributes.get(element);
  if (!translated) {
    translated = new Map();
    translatedAttributes.set(element, translated);
  }
  if (!force && current === translated.get(name)) return;
  const source = force ? values.get(name) ?? current : current;
  values.set(name, source);
  const next = translate(source, language);
  translated.set(name, next);
  if (next !== current) element.setAttribute(name, next);
}

function scanTree(root, language, force = false) {
  if (root.nodeType === Node.TEXT_NODE) {
    updateText(root, language, force);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root !== document) return;
  if (root.nodeType === Node.ELEMENT_NODE) {
    ATTRIBUTE_NAMES.forEach((name) => updateAttribute(root, name, language, force));
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) updateText(node, language, force);
  if (root.querySelectorAll) {
    root.querySelectorAll(ATTRIBUTE_NAMES.map((name) => `[${name}]`).join(',')).forEach((element) => {
      ATTRIBUTE_NAMES.forEach((name) => updateAttribute(element, name, language, force));
    });
  }
}

const LanguageContext = createContext(null);

export function LanguageProvider({ children }) {
  const [language, setLanguage] = useState(() => localStorage.getItem(STORAGE_KEY) === 'fr' ? 'fr' : 'en');

  useLayoutEffect(() => {
    document.documentElement.lang = language;
    localStorage.setItem(STORAGE_KEY, language);
    scanTree(document.body, language, true);
    const observer = new MutationObserver((records) => {
      records.forEach((record) => {
        if (record.type === 'characterData') updateText(record.target, language);
        else if (record.type === 'attributes') updateAttribute(record.target, record.attributeName, language);
        else record.addedNodes.forEach((node) => scanTree(node, language));
      });
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRIBUTE_NAMES,
    });
    return () => observer.disconnect();
  }, [language]);

  const value = useMemo(() => ({
    language,
    setLanguage: (next) => {
      if (next !== 'en' && next !== 'fr') return;
      localStorage.setItem(STORAGE_KEY, next);
      setLanguage(next);
    },
  }), [language]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error('useLanguage must be used within LanguageProvider.');
  return context;
}

export function LanguageSwitcher() {
  const { language, setLanguage } = useLanguage();
  return (
    <label className="inline-flex items-center gap-1.5 text-sm font-medium">
      <span className="sr-only">Language</span>
      <select
        aria-label="Language"
        value={language}
        onChange={(event) => setLanguage(event.target.value)}
        className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm text-navy-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
      >
        <option value="en">English</option>
        <option value="fr">Français</option>
      </select>
    </label>
  );
}
