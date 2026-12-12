const Contacts = require('../models/Contact');
const {
  parsePagination,
  applyPagination,
  createPage,
  escapeSearchTerm,
} = require('../utils/pagination');

function createSearchFilter(search) {
  const escapedSearch = escapeSearchTerm(search);
  return {
    $or: [
      { name: { $regex: escapedSearch, $options: 'i' } },
      { email: { $regex: escapedSearch, $options: 'i' } },
      { subj: { $regex: escapedSearch, $options: 'i' } },
      { phone: { $regex: escapedSearch, $options: 'i' } },
    ],
  };
}

function createQueryError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

/**
 * @method GET
 * @description This method gets all contact msgs from database
 * @access Admin
 */
async function getAllMsgs(req, res) {
  try {
    const pagination = parsePagination(req.query);
    const status = req.query.status || 'all';
    const sortOrder = req.query.sort || 'newest';

    if (!['all', 'unread', 'read'].includes(status)) {
      throw createQueryError('status must be all, unread, or read');
    }
    if (!['newest', 'oldest'].includes(sortOrder)) {
      throw createQueryError('sort must be newest or oldest');
    }

    const filters = [];
    if (status === 'unread') filters.push({ isRead: false });
    if (status === 'read') filters.push({ isRead: true });

    if (req.query.search !== undefined && req.query.search !== '') {
      if (typeof req.query.search !== 'string' || req.query.search.trim()) {
        filters.push(createSearchFilter(req.query.search));
      }
    }

    const filter = filters.length > 1
      ? { $and: filters }
      : filters[0] || {};
    const sort = sortOrder === 'oldest'
      ? { createdAt: 1, _id: 1 }
      : { createdAt: -1, _id: -1 };

    const contacts = await applyPagination(
      Contacts.find(filter),
      pagination,
      sort
    );
    return res.status(200).json({
      successful: true,
      ...createPage(contacts, pagination),
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      successful: false,
      msg: error.statusCode === 400 ? error.message : 'Unable to retrieve contact messages right now',
    })
  }
}

/**
 * @method GET
 * @description This method gets all matched msgs from the database
 * @access Private
 */
async function getMatchedMsgs(req, res) {
  try {
    const { search } = req.params;
    const pagination = parsePagination(req.query);
    const msgs = await applyPagination(
      Contacts.find(createSearchFilter(search)),
      pagination,
      { createdAt: -1, _id: -1 }
    );
    return res.status(200).json({
      successful: true,
      ...createPage(msgs, pagination),
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      successful: false,
      msg: error.statusCode === 400 ? error.message : 'Unable to search contact messages right now',
    });
  }
}

/**
 * @method GET
 * @description This method gets all un readed msgs only
 * @access Private
 */
async function getNewMsgs(req, res) {
  try {
    const pagination = parsePagination(req.query);
    const msgs = await applyPagination(
      Contacts.find({ isRead: false }),
      pagination,
      { createdAt: -1, _id: -1 }
    );
    return res.status(200).json({
      successful: true,
      ...createPage(msgs, pagination),
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      successful: false,
      msg: error.statusCode === 400 ? error.message : 'Unable to retrieve unread messages right now',
    });
  }
}

/**
 * @method POST
 * @description This method adds a new msg to database
 * @access Public
 */
async function addNewMsg(req, res) {
  try {
    if (req.body.isLoggedIn !== false) {
      return res.status(400).json({
        successful: false,
        msg: 'Contact submissions must use the guest contact form',
      });
    }
    const newContact = new Contacts({
      name: req.body.name,
      email: req.body.email,
      subj: req.body.subj,
      msg: req.body.msg,
      isLoggedIn: false,
    });
    await newContact.save();
    return res.status(201).json({
      successful: true,
      data: newContact,
    });
  } catch (error) {
    return res.status(500).json({
      successful: false,
      msg: error.message,
    });
  }
}

/**
 * @method DELETE
 * @description This method removes a contact msg from database by id
 * @access Admin
 */
async function removeMsg(req, res) {
  try {
    const { id } = req.params;
    const contact = await Contacts.findByIdAndDelete(id);
    if (!contact) {
      return res.status(404).json({
        successful: false,
        msg: 'Contact message not found',
      });
    }
    return res.status(200).json({
      successful: true,
      msg: 'Contact deleted successfully!',
    });
  } catch (error) {
    return res.status(500).json({
      sucessful: false,
      msg: error.message,
    });
  }
}

/**
 * @method GET
 * @description This method just modifing the msg to me readed
 * @access Private
 */
async function markAsRead(req, res) {
  try {
    const { id } = req.params;
    const contact = await Contacts.findByIdAndUpdate(id, { isRead: true }, {
      new: true,
      runValidators: true,
    });
    if (!contact) {
      return res.status(404).json({
        successful: false,
        msg: 'Contact message not found',
      });
    }
    return res.status(200).json({
      successful: true,
      msg: 'Message is readed',
    });
  } catch (error) {
    return res.status(500).json({
      successful: false,
      msg: error.message,
    });
  }
}

/**
 * @method GET
 * @description This method gets all read messages
 * @access Private
 */
async function getReadMsgs(req, res) {
  try {
    const pagination = parsePagination(req.query);
    const msgs = await applyPagination(
      Contacts.find({ isRead: true }),
      pagination,
      { createdAt: -1, _id: -1 }
    );
    return res.status(200).json({
      successful: true,
      ...createPage(msgs, pagination),
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      successful: false,
      msg: error.statusCode === 400 ? error.message : 'Unable to retrieve read messages right now',
    });
  }
}

module.exports = {
  getAllMsgs,
  getMatchedMsgs,
  getNewMsgs,
  addNewMsg,
  removeMsg,
  markAsRead,
  getReadMsgs,
};
